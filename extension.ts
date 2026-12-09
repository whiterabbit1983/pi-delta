import { randomUUID } from 'node:crypto';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { clean, command, Feed, messageUpdate, producer, watch } from './delta.ts';

import { Comments } from './comments.ts';
import { object } from './protocol.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const openDelta = promisify(execFile);
type Binding = { ctl: AbortController; id: string; ref: string; next: number; ready: boolean; comments: Comments; url?: string };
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
      const b: Binding = { comments: new Comments(), ctl: new AbortController(), id: randomUUID(), ref: arg, next: 0, ready: false };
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
          const result = Array.isArray(invited.results) ? invited.results.map(object).find(r => typeof r.email === 'string' && r.email.toLowerCase() === arg.toLowerCase()) : undefined;
          if (invited.operation !== 'invited' || result?.status !== 'invited' || typeof invited.url !== 'string') throw new Error(typeof result?.message === 'string' ? result.message : 'Invitation not confirmed');
          link = invited.url;
          ctx.ui.notify(`Delta invitation: ${clean(link)}`, 'info');
        }
        const state = await run(['status', b.ref, ...producer(b.id)]);
        const p = object(state.producer);
        if (state.operation !== 'status' || p.source !== 'pi' || p.external_id !== b.id || typeof p.next_sequence !== 'number' || !Number.isSafeInteger(p.next_sequence) || p.next_sequence < 1 || object(state.access).state !== 'granted') throw new Error('Delta did not confirm thread access and Pi producer state');
        b.next = p.next_sequence;
        const candidate = state.url || link;
        if (typeof candidate === 'string' && /^https:\/\/delta\.dev\/[^\s]+$/.test(candidate)) b.url = candidate;
        const feed = new Feed();
        ctx.ui.setStatus('delta', 'Delta: connecting');
        void watch(b.ref, b.id, b.ctl.signal, frame => {
          if (active !== b) return;
          if (frame.type === 'live') {
            b.ready = true; ctx.ui.setStatus('delta', 'Delta: sharing text');
            ctx.ui.notify(`Delta connected: ${clean(link)}`, 'info');
          }
          const changed = b.comments.apply(frame) || feed.apply(frame);
          if ((changed || frame.type === 'live') && b.ready) {
            const recent = b.comments.entries().slice(0, 2).reverse();
            ctx.ui.setWidget('delta', ['Delta · latest messages', ...feed.lines(), ...(recent.length ? ['Comments · /delta-comments', ...recent.map(id => b.comments.preview(id))] : [])]);
          }
        }).catch(e => failed(b, ctx, e));
      } catch (e) { failed(b, ctx, e); }
    };
  }
  pi.registerCommand('delta-share', { description: 'Create a shared text thread and invite one person by email', handler: connect(false) });
  pi.registerCommand('delta-join', { description: 'Participate in a shared Delta text thread', handler: connect(true) });
  pi.registerCommand('delta-leave', { description: 'Stop sharing and disconnect (does not revoke access)', handler: async (_args, ctx) => stop(ctx) });
  pi.registerCommand('delta-comments', { description: 'Browse comments and replies from the connected thread (read only)', handler: async (_args, ctx) => {
    const b = active;
    if (!b?.ready) return ctx.ui.notify('Connect to a Delta thread first.', 'warning');
    const ids = b.comments.entries();
    if (!ids.length) return ctx.ui.notify('No delivered comments in this thread.', 'info');
    const options = ids.map((id, i) => `${i + 1}. ${b.comments.preview(id)}`);
    const choice = await ctx.ui.select('Delta comments · choose to read', options);
    if (!choice || active !== b) return;
    ctx.ui.notify(b.comments.detail(ids[options.indexOf(choice)]) ?? 'Comment removed.', 'info');
  } });
  pi.registerCommand('delta-comment', { description: 'Open the connected thread in Delta GUI to write a comment or reply', handler: async (_args, ctx) => {
    const b = active;
    if (!b?.ready || !b.url) return ctx.ui.notify('No connected Delta thread link available.', 'warning');
    try { await openDelta('delta', ['open', '--', b.url], { timeout: 10000, signal: b.ctl.signal }); }
    catch (e) { if (active === b) ctx.ui.notify(`Could not open Delta. Open ${b.url} to comment.`, 'warning'); }
  } });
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
