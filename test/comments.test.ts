import test from "node:test";
import assert from "node:assert/strict";
import { Comments } from "../comments.ts";

const frame = (id: string, patch: Record<string, unknown> = {}) => ({
    type: "comment",
    comment: { id, chain: id, text: "Check this", author: { name: "Ada" }, ...patch },
});
test("out-of-order replies inherit live transcript targets and reflect edits and removals", () => {
    const c = new Comments();
    c.apply(frame("reply", { chain: "root", after_id: "root", author: { name: "Ira" }, text: "Fixed" }));
    assert.match(c.detail("reply")!, /Ira replied/);
    c.apply(frame("root", { target: { kind: "transcript", quote: "empty query" } }));
    assert.match(c.detail("reply")!, /Ira replied to Ada[\s\S]*empty query[\s\S]*Check this[\s\S]*Fixed/);
    c.apply(frame("root", { text: "Edited" }));
    assert.match(c.detail("reply")!, /Edited/);
    c.apply({ type: "comment.remove", id: "root" });
    assert.equal(c.detail("root"), undefined);
    assert.doesNotMatch(c.detail("reply")!, /Edited|Ada/);
});
test("file ranges, attribution and safe display for terminal data", () => {
    const c = new Comments();
    c.apply(
        frame("file", {
            co_authors: [{ name: "Ada" }, { name: "Ira" }],
            text: "\x1b[31mred\nline two",
            target: {
                kind: "file",
                path: "a.ts",
                regions: [{ first_line: 7, last_line: 9, status: "added", text: "return 0;" }],
            },
            routed_to: "child",
        }),
    );
    assert.match(c.detail("file")!, /Ada, Ira commented[\s\S]*a.ts:7–9\n\+ return 0;[\s\S]*red\nline two[\s\S]*child/);
    assert.doesNotMatch(c.preview("file"), /[\x1b\n]/);
    for (let i = 0; i < 501; i++) c.apply(frame(String(i)));
    assert.equal(c.entries().length, 500);
    assert.equal(c.detail("file"), undefined);
});
