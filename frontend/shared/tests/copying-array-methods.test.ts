import { COPYING_ARRAY_METHODS } from "@ronin/shared/copying-array-methods";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const names = Object.keys(COPYING_ARRAY_METHODS);
const native = names.map(
    (name) => [name, Object.getOwnPropertyDescriptor(Array.prototype, name)!] as const,
);

beforeEach(() => {
    for (const name of names) {
        Reflect.deleteProperty(Array.prototype, name);
    }
    vi.resetModules();
});

afterEach(() => {
    for (const [name, descriptor] of native) {
        Object.defineProperty(Array.prototype, name, descriptor);
    }
});

test("a browser without the copying array methods gets them, each leaving its array as it was", async () => {
    const kept = [3, 1, 2];
    expect("toSorted" in kept).toBe(false);

    await import("@ronin/shared/copying-array-methods");

    expect(kept.toSorted((first, second) => first - second)).toEqual([1, 2, 3]);
    expect(kept.toReversed()).toEqual([2, 1, 3]);
    expect(kept.toSpliced(1, 1, 8, 9)).toEqual([3, 8, 9, 2]);
    expect(kept.with(2, 7)).toEqual([3, 1, 7]);
    expect(kept).toEqual([3, 1, 2]);
    expect(Object.keys(kept)).toEqual(["0", "1", "2"]);
});
