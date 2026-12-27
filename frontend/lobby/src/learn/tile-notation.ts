import { type TileFace, isTileFace } from "@ronin/shared/tile-faces";

export interface TileRow {
    readonly drawn: TileFace | null;
    readonly groupSizes?: readonly number[];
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

function parseLine(notation: string): readonly (readonly TileFace[])[] | null {
    const groups = notation.split(" ").map(parseTiles);
    return groups.every((group) => group !== null) ? groups : null;
}

export function parseTileRow(notation: string): TileRow | null {
    const [held = "", drawnNotation, ...extra] = notation.split(" + ");
    const [first = "", rest, ...more] = held.split(" / ");
    const start = parseLine(first);
    const end = rest === undefined ? [] : parseLine(rest);
    const drawn = drawnNotation === undefined ? [] : parseTiles(drawnNotation);
    if (start === null || end === null || drawn === null || drawn.length > 1) {
        return null;
    }
    const isGrouped = first.includes(" ") || rest?.includes(" ") === true;
    if (extra.length > 0 || more.length > 0 || (isGrouped && drawn.length > 0)) {
        return null;
    }
    const groups = [...start, ...end];
    return {
        drawn: drawn[0] ?? null,
        tiles: groups.flat(),
        ...(isGrouped && { groupSizes: groups.map(({ length }) => length) }),
        ...(rest !== undefined && { wrap: start.flat().length }),
    };
}
