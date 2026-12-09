import { randomUUID } from 'node:crypto';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { clean, command, Feed, messageUpdate, producer, watch } from './delta.js';

type Binding = { ctl: AbortController; id: string; ref: string; next: number; ready: boolean };
export default function deltaPi(pi: ExtensionAPI) {
  let active: Binding | undefined;
  function stop(ctx: ExtensionContext) {
    const old = active; active = undefined; old?.ctl.abort();
    ctx.ui.setStatus('delta', undefined); ctx.ui.setWidget('delta', undefined);
  }
  function failed(b: Binding, ctx: ExtensionContext, e: unknown) {
    if (active !== b) return;
    stop(ctx);
    ctx.ui.notify(`Delta disconnected: ${clean(e).slice(0, 500)}. Recording stopped; use /delta-join to reconnect.`, 'error');
  }
  pi.on('session_shutdown', (_e, ctx) => stop(ctx));

  function connect(join: boolean) {
    return async (arg: string, ctx: ExtensionContext) => {
      if (!ctx.hasUI) return;
      if (active) return ctx.ui.notify('Already connecting or connected. Use /delta-leave first.', 'warning');
      arg = arg.trim();
      if (join ? !arg || /^-|\s/.test(arg) : !/^[^\s@-][^\s@]*@[^\s@]+\.[^\s@]+$/.test(arg))
        return ctx.ui.notify(join ? 'Usage: /delta-join <thread URL or ID>' : 'Usage: /delta-share <colleague email>', 'warning');
      const b = { ctl: new AbortController(), id: randomUUID(), ref: arg, next: 0, ready: false };
      active = b;
      try {
        if (!await ctx.ui.confirm('Delta', `${join ? 'Join ' : 'Invite '}${clean(arg)} and share subsequent user and assistant text? Files and earlier history are not sent.`)) { if (active === b) stop(ctx); return; }
        if (active !== b) return;
        const run = (args: string[]) => command(args, b.ctl.signal);
        let link = arg;
        if (!join) {
          const created = await run(['create', ...producer(b.id)]);
          if (created.operation !== 'created' || typeof created.thread_id !== 'string') throw new Error('Invalid create receipt');
          b.ref = created.thread_id;
          const invited = await run(['invite', b.ref, arg]);
          const result = invited.results?.find((r: {email: string}) => r.email.toLowerCase() === arg.toLowerCase());
          if (invited.operation !== 'invited' || result?.status !== 'invited' || typeof invited.url !== 'string') throw new Error(result?.message || 'Invitation not confirmed');
          link = invited.url;
          ctx.ui.notify(`Delta invitation: ${clean(link)}`, 'info');
        }
        const state = await run(['status', b.ref, ...producer(b.id)]);
        if (state.operation !== 'status' || state.producer?.source !== 'pi' || state.producer.external_id !== b.id || !Number.isSafeInteger(state.producer.next_sequence) || state.producer.next_sequence < 1 || state.access?.state !== 'granted') throw new Error('Delta did not confirm thread access and Pi producer state');
        b.next = state.producer.next_sequence;
        const feed = new Feed();
        ctx.ui.setStatus('delta', 'Delta: connecting');
        void watch(b.ref, b.id, b.ctl.signal, frame => {
          if (active !== b) return;
          if (frame.type === 'live') {
            b.ready = true; ctx.ui.setStatus('delta', 'Delta: sharing text');
            ctx.ui.notify(`Delta connected: ${clean(link)}`, 'info');
          }
          if ((feed.apply(frame) || frame.type === 'live') && b.ready) ctx.ui.setWidget('delta', ['Delta · latest messages', ...feed.lines()]);
        }).catch(e => failed(b, ctx, e));
      } catch (e) { failed(b, ctx, e); }
    };
  }
  pi.registerCommand('delta-share', { description: 'Create a shared text thread and invite one person by email', handler: connect(false) });
  pi.registerCommand('delta-join', { description: 'Participate in a shared Delta text thread', handler: connect(true) });
  pi.registerCommand('delta-leave', { description: 'Stop sharing and disconnect (does not revoke access)', handler: async (_args, ctx) => stop(ctx) });
  let delivery = Promise.resolve();
  pi.on('message_end', async ({ message }, ctx) => {
    const b = active;
    if (!b?.ready) return;
    const update = messageUpdate(message, randomUUID());
    if (!update) return;
    delivery = delivery.then(async () => {
      if (active !== b) return;
      const sequence = b.next;
      const receipt = await command(['append', b.ref, ...producer(b.id), '--producer-name', 'Pi'], b.ctl.signal,
        JSON.stringify({ schemaVersion: 1, sequence, update }) + '\n');
      if (receipt.operation !== 'appended' || receipt.sequence !== sequence || receipt.disposition !== 'recorded' || receipt.next_sequence !== sequence + 1) throw new Error('Message delivery not confirmed');
      b.next = receipt.next_sequence;
    }).catch(e => failed(b, ctx, e));
    await delivery;
  });
}
