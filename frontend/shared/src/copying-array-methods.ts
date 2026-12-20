export const COPYING_ARRAY_METHODS = {
    toReversed(this: readonly unknown[]): unknown[] {
        const copy = [...this];
        copy.reverse();
        return copy;
    },
    toSorted(
        this: readonly unknown[],
        compare?: (first: unknown, second: unknown) => number,
    ): unknown[] {
        const copy = [...this];
        copy.sort(compare);
        return copy;
    },
    toSpliced(this: readonly unknown[], ...change: [number, number, ...unknown[]]): unknown[] {
        const copy = [...this];
        copy.splice(...change);
        return copy;
    },
    with(this: readonly unknown[], index: number, value: unknown): unknown[] {
        const place = index < 0 ? this.length + index : index;
        if (place < 0 || place >= this.length) {
            throw new RangeError(`Invalid index: ${index}`);
        }
        const copy = [...this];
        copy[place] = value;
        return copy;
    },
};

for (const [name, value] of Object.entries(COPYING_ARRAY_METHODS)) {
    if (!(name in Array.prototype)) {
        Object.defineProperty(Array.prototype, name, {
            configurable: true,
            value,
            writable: true,
        });
    }
}
