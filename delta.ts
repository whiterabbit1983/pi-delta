import { execFile, spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";

import { object, type Obj } from "./protocol.ts";

// Remote strings are terminal data, never terminal markup or model input.
export const clean = (value: unknown) =>
    stripVTControlCharacters(String(value)).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
export const producer = (id: string) => ["--source", "pi", "--external-id", id];
export function command(args: string[], signal: AbortSignal, input = ""): Promise<Obj> {
    return new Promise<Obj>((resolve, reject) => {
        const child = execFile(
            "delta",
            ["thread", ...args, "--json"],
            { signal, timeout: 20000, maxBuffer: 4 * 1024 * 1024 },
            (err, stdout, stderr) => {
                try {
                    if (err) {
                        let reason;
                        try {
                            reason = JSON.parse(stdout).error?.message;
                        } catch {}
                        throw new Error(clean(reason || stderr || err.message).slice(0, 500));
                    }
                    const result = object(JSON.parse(stdout));
                    if (result.error) throw new Error(clean(object(result.error).message));
                    resolve(result);
                } catch (e) {
                    reject(e);
                }
            },
        );
        child.stdin?.on("error", () => {}); // Exit status reports rejection/early close.
        child.stdin?.end(input);
    });
}

export function messageUpdate(value: unknown, messageId: string) {
    const message = object(value);
    if (message.role !== "user" && message.role !== "assistant") return;
    const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    if (!Array.isArray(blocks)) return;
    const content = blocks
        .filter((b) => b?.type === "text" && typeof b.text === "string" && b.text.trim())
        .map(({ text }) => ({ type: "text", text }));
    if (content.length)
        return { sessionUpdate: message.role === "user" ? "user_message" : "agent_message", messageId, content };
}

export class Feed {
    items = new Map<string, { author: string; text: string }>();
    apply(e: Obj) {
        const i = object(e.item);
        if (
            e.type === "item" &&
            typeof i.id === "string" &&
            (i.kind === "user_message" || i.kind === "agent_message")
        ) {
            this.items.set(i.id, {
                author: clean(object(i.author).name || (i.kind === "user_message" ? "Person" : "Agent")).slice(0, 80),
                text: clean(object(i.content).text || "").slice(-2000),
            });
            if (this.items.size > 24) this.items.delete(this.items.keys().next().value!);
        } else if (e.type === "item.append" && typeof e.id === "string" && this.items.has(e.id)) {
            const row = this.items.get(e.id)!;
            row.text = (row.text + clean(e.text)).slice(-2000);
        } else if (e.type === "remove" && typeof e.id === "string") this.items.delete(e.id);
        else return false;
        return true;
    }
    lines() {
        return [...this.items.values()].slice(-4).map((i) => `${i.author}: ${i.text.slice(-240)}`);
    }
}

export async function watch(ref: string, id: string, signal: AbortSignal, onFrame: (frame: Obj) => void) {
    const child = spawn("delta", ["thread", "watch", ref, ...producer(id), "--participate", "Pi", "--json"], {
        signal,
        stdio: ["ignore", "pipe", "pipe"],
    });
    let diagnostic = "",
        pending = "";
    const closed = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
    });
    closed.catch(() => {});
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
        diagnostic = (diagnostic + chunk).slice(-500);
    });
    child.stdout.setEncoding("utf8");
    try {
        for await (const chunk of child.stdout) {
            pending += chunk;
            if (pending.length > 4 * 1024 * 1024) throw new Error("Delta watch frame too large");
            let end;
            while ((end = pending.indexOf("\n")) >= 0) {
                const line = pending.slice(0, end).trim();
                pending = pending.slice(end + 1);
                if (!line) continue;
                const frame = object(JSON.parse(line));
                if (frame.error) throw new Error(clean(object(frame.error).message));
                onFrame(frame);
            }
        }
        const code = await closed;
        throw new Error(clean(diagnostic) || `Delta watch ended (${code})`);
    } finally {
        child.kill();
    }
}
