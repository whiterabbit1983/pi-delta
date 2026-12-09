import { clean } from "./delta.ts";
import { object, type Obj } from "./protocol.ts";
type Comment = {
    id: string;
    chain: string;
    parent: string | null;
    author: string;
    text: string;
    target: string;
    routed: string;
};

const clip = (value: unknown, n: number) => (typeof value === "string" ? clean(value).slice(0, n) : "");
const multiline = (value: unknown, n: number) =>
    typeof value === "string" ? value.slice(0, n).replace(/\r\n/g, "\n").split("\n").map(clean).join("\n") : "";
const key = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 512;
function target(value: unknown) {
    const t = object(value);
    if (t?.kind === "transcript") return multiline(t.quote, 4096);
    if (t?.kind !== "file") return "";
    const regions = Array.isArray(t.regions)
        ? t.regions.slice(0, 16).filter((r) => Number.isSafeInteger(r?.first_line) && Number.isSafeInteger(r.last_line))
        : [];
    const where = regions
        .map((r) => (r.first_line === r.last_line ? r.first_line : `${r.first_line}–${r.last_line}`))
        .join(", ");
    const excerpt =
        multiline(t.selected, 4096) ||
        regions
            .map((r) => `${r.status === "added" ? "+" : r.status === "deleted" ? "-" : " "} ${multiline(r.text, 1024)}`)
            .join("\n");
    return [clip(t.path, 512) + (where ? `:${where}` : ""), excerpt].filter(Boolean).join("\n").slice(0, 5200);
}

// State belongs to one watch snapshot, not to the Pi session history or model context.
export class Comments {
    rows = new Map<string, Comment>();
    apply(e: Obj) {
        if (e.type === "comment.remove") return key(e.id) && this.rows.delete(e.id);
        const c = object(e.comment);
        if (e.type !== "comment" || !key(c?.id) || !key(c.chain) || typeof c.text !== "string") return false;
        const names = [c.author, ...(Array.isArray(c.co_authors) ? c.co_authors.slice(0, 12) : [])]
            .map((p) => clip(object(p).name, 80))
            .filter(Boolean);
        const author = [...new Set(names)].join(", ") || (c.agent ? "Delta agent" : "Someone in Delta");
        const row = {
            id: c.id,
            chain: c.chain,
            parent: key(c.after_id) ? c.after_id : null,
            author,
            text: multiline(c.text, 16384),
            target: target(c.target),
            routed: clip(c.routed_to, 256),
        };
        this.rows.set(c.id, row);
        if (this.rows.size > 500) this.rows.delete(this.rows.keys().next().value!);
        return true;
    }
    describe(id: string) {
        const r = this.rows.get(id);
        if (!r) return;
        const reply = r.chain !== r.id;
        const parent = reply && r.parent ? this.rows.get(r.parent) : null;
        const quote = (reply ? this.rows.get(r.chain)?.target : r.target) || "";
        return {
            title: `${reply ? "↳ " : ""}${r.author}${reply ? (parent ? ` replied to ${parent.author}` : " replied") : " commented"}`,
            quote,
            parentText: parent?.text || "",
            text: r.text,
            routed: r.routed,
        };
    }
    detail(id: string) {
        const d = this.describe(id);
        return (
            d &&
            [
                d.title,
                d.quote && `Target: ${d.quote}`,
                d.parentText && `In reply to: ${d.parentText}`,
                d.text,
                d.routed && `Routed to subthread: ${d.routed}`,
            ]
                .filter(Boolean)
                .join("\n\n")
        );
    }
    entries() {
        return [...this.rows.keys()].reverse();
    }
    preview(id: string) {
        const d = this.describe(id);
        return d
            ? `${d.title}${d.quote ? ` · ${clean(d.quote).slice(0, 70)}` : ""}: ${clean(d.text).slice(0, 160)}`
            : "";
    }
}
