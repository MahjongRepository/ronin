import { type TileFace, isTileFace } from "@ronin/shared/tile-faces";

export interface TileRow {
    readonly drawn: TileFace | null;
    readonly tiles: readonly TileFace[];
    readonly wrap?: number;
}

export function parseTiles(notation: string): readonly TileFace[] | null {
    if (!/^(?:\d+[mpsz])+$/.test(notation)) {
        return null;
    }
    const faces = [...notation.matchAll(/\d+[mpsz]/g)].flatMap(([group]) =>
        Array.from(group.slice(0, -1), (rank) => rank + group.slice(-1)),
    );
    return faces.every(isTileFace) ? faces : null;
}

export function parseTileRow(notation: string): TileRow | null {
    const [held = "", drawnNotation, ...extra] = notation.split(" + ");
    const [first = "", rest, ...more] = held.split(" / ");
    const start = parseTiles(first);
    const end = rest === undefined ? [] : parseTiles(rest);
    const drawn = drawnNotation === undefined ? [] : parseTiles(drawnNotation);
    if (start === null || end === null || drawn === null || drawn.length > 1) {
        return null;
    }
    if (extra.length > 0 || more.length > 0) {
        return null;
    }
    return {
        drawn: drawn[0] ?? null,
        tiles: [...start, ...end],
        ...(rest !== undefined && { wrap: start.length }),
    };
}
