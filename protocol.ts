// The CLI runs out of process. Narrow JSON at the boundary, not by asserting a protocol version.
export type Obj = Record<string, unknown>;
export function object(value: unknown): Obj {
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}
