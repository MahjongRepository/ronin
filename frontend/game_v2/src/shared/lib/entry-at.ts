export function entryAt<Entry>(entries: readonly Entry[], index: number, name: string): Entry {
    const entry = entries[index];
    if (entry === undefined) {
        throw new Error(`No ${name} ${index} among ${entries.length}`);
    }
    return entry;
}
