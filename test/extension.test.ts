import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import extension from "../extension.ts";
import { Feed, messageUpdate } from "../delta.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

test("export only visible message text; bound and sanitize the terminal feed", () => {
    assert.equal(messageUpdate({ role: "toolResult", content: "secret" }, "a"), undefined);
    assert.deepEqual(
        messageUpdate(
            {
                role: "assistant",
                content: [
                    { type: "thinking", thinking: "secret" },
                    { type: "text", text: "ok", internal: "x" },
                ],
            },
            "b",
        )?.content,
        [{ type: "text", text: "ok" }],
    );
    const f = new Feed();
    f.apply({
        type: "item",
        item: { kind: "user_message", id: "a", author: { name: "\x1b[31mAda" }, content: { text: "hello" } },
    });
    f.apply({ type: "item.append", id: "a", text: " world" });
    assert.deepEqual(f.lines(), ["Ada: hello world"]);
    f.apply({ type: "remove", id: "a" });
    assert.deepEqual(f.lines(), []);
});

test("share, join, write, watch and leave through a substitute CLI", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "delta-pi-test-")),
        path = process.env.PATH;
    t.after(async () => {
        process.env.PATH = path;
        await rm(dir, { recursive: true, force: true });
    });
    process.env.PATH = `${dir}:${path}`;
    await writeFile(
        join(dir, "delta"),
        `#!/usr/bin/env node
const fs=require('node:fs'), args=process.argv.slice(2), id=args[args.indexOf('--external-id')+1], out=x=>console.log(JSON.stringify(x));
if(args.includes('--source') && !args.includes('pi'))process.exit(1);
switch(args[1]){
 case 'create':out({operation:'created',thread_id:'t'});break;
 case 'invite':out({operation:'invited',url:'https://delta.dev/join/test',results:[{email:args[3],status:'invited'}]});break;
 case 'status':out({operation:'status',thread_id:'t',access:{state:'granted'},producer:{source:'pi',external_id:id,next_sequence:1}});break;
 case 'watch':out({type:'comment',comment:{id:'c',chain:'c',author:{name:'Ira'},text:'Try another case',target:{kind:'transcript',quote:'search'}}});out({type:'live'});out({type:'comment',comment:{id:'r',chain:'c',after_id:'c',text:'Initial reply'}});out({type:'comment',comment:{id:'r',chain:'c',after_id:'c',text:'Edited reply'}});out({type:'comment',comment:{id:'gone',chain:'gone',text:'Temporary'}});out({type:'comment.remove',id:'gone'});out({type:'item',item:{id:'a',kind:'user_message',author:{name:'Ada'},content:{text:'Shared'}}});setInterval(()=>{},10000);break;
 case 'append':const r=JSON.parse(fs.readFileSync(0,'utf8'));fs.appendFileSync(${JSON.stringify(join(dir, "log"))},JSON.stringify(r)+'\\n');out({operation:'appended',disposition:'recorded',sequence:r.sequence,next_sequence:r.sequence+1});break;
 default:process.exit(1);
}`,
        { mode: 0o755 },
    );
    const notices: string[] = [];
    let widget: string[] | undefined;
    type Ref = { thread: string; id: string };
    const entries: { type: string; customType: string; data: Ref }[] = [];
    const theme = { bold: (s: string) => s, fg: (_color: string, s: string) => s };
    type Renderer = (entry: { data: Ref }, opts: object, t: typeof theme) => { render(width: number): string[] };
    let renderer: Renderer;
    const ctx = {
        hasUI: true,
        sessionManager: { getBranch: () => entries },
        ui: {
            confirm: async () => true,
            select: async (_title: string, choices: string[]) => choices[0],
            setStatus() {},
            setWidget: (_k: string, v: string[] | undefined) => (widget = v),
            notify: (v: string) => notices.push(v),
        },
    };
    type Cmd = (arg: string, context: typeof ctx) => Promise<void>;
    type Hook = (event: unknown, context: typeof ctx) => void | Promise<void>;
    const cmds: Record<string, Cmd> = {},
        events: Record<string, Hook> = {};
    extension({
        registerEntryRenderer: (_k: string, fn: Renderer) => {
            renderer = fn;
        },
        appendEntry: (customType: string, data: Ref) => entries.push({ type: "custom", customType, data }),
        registerCommand: (k: string, v: { handler: Cmd }) => (cmds[k] = v.handler),
        on: (k: string, v: Hook) => (events[k] = v),
    } as unknown as ExtensionAPI);
    t.after(() => events.session_shutdown({}, ctx));
    for (const [cmd, arg] of [
        ["delta-share", "ada@example.org"],
        ["delta-join", "https://delta.dev/join/test"],
    ]) {
        await cmds[cmd](arg, ctx);
        for (let i = 0; i < 100 && !widget?.includes("Ada: Shared"); i++) await sleep(20);
        assert.ok(widget?.includes("Ada: Shared"), notices.join("\n"));
        assert.ok(!widget?.some((s) => s.includes("Ira commented")));
        assert.deepEqual(
            entries.map((e) => e.data),
            ["c", "r", "gone"].map((id) => ({ thread: "t", id })),
        );
        const render = (i: number) => renderer(entries[i], {}, theme).render(80).join("\n");
        assert.match(render(0), /Ira commented\n│ search\nTry another case/);
        assert.match(render(1), /↳ Someone in Delta replied to Ira\n│ Try another case\nEdited reply/);
        assert.equal(render(2), "");
        await cmds["delta-comments"]("", ctx);
        assert.match(notices.at(-1)!, /Target: search[\s\S]*Try another case/);
        await events.message_end({ message: { role: "user", content: "hi" } }, ctx);
        await cmds["delta-leave"]("", ctx);
        assert.equal(render(0), "");
        await events.message_end({ message: { role: "user", content: "private" } }, ctx);
    }
    const records = (await readFile(join(dir, "log"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    assert.deepEqual(
        records.map((r) => [r.sequence, r.update.content[0].text]),
        [
            [1, "hi"],
            [1, "hi"],
        ],
    );
});
