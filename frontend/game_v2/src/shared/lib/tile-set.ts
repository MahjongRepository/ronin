import { localStore } from "@ronin/shared/local-store";

import { DEFAULT_TILE_SET, TILE_SETS, type TileSet } from "./tile-sets";

const TILE_SET_ATTRIBUTE = "data-tile-set";

function isTileSet(value: unknown): value is TileSet {
    return TILE_SETS.some((set) => set === value);
}

const store = localStore<TileSet>(
    "ronin.v2.tile-set",
    (stored) => (isTileSet(stored) ? stored : DEFAULT_TILE_SET),
    DEFAULT_TILE_SET,
);

const listeners = new Set<(set: TileSet) => void>();

export function pageTileSet(): TileSet {
    const shown = document.documentElement.getAttribute(TILE_SET_ATTRIBUTE);
    return isTileSet(shown) ? shown : DEFAULT_TILE_SET;
}

function showTileSet(set: TileSet): void {
    document.documentElement.setAttribute(TILE_SET_ATTRIBUTE, set);
}

/** Show and keep `set`, telling each listener when it differs from the set shown before. */
export function applyTileSet(set: TileSet): void {
    const changed = set !== pageTileSet();
    showTileSet(set);
    store.save(set);
    if (changed) {
        for (const listener of listeners) {
            listener(set);
        }
    }
}

export function restoreTileSet(): void {
    showTileSet(store.load());
}

/** Call `listener` each time the chosen tile set changes; returns the call that stops it. */
export function subscribeTileSet(listener: (set: TileSet) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
