import { type TileFace, isTileFace, plainFace } from "@ronin/shared/tile-faces";

export interface CalledGroup {
    readonly faces: readonly TileFace[];
    readonly taken: number;
}

export interface TileRow {
    readonly called: readonly CalledGroup[];
    readonly drawn: TileFace | null;
    readonly groupSizes?: readonly number[];
    readonly tiles: readonly TileFace[];
    readonly wrap?: number;
}

export interface TileDiscards {
    readonly faces: readonly TileFace[];
    readonly riichi: number | null;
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

function isSequence(faces: readonly TileFace[]): boolean {
    const ranks = faces
        .map((face) => Number(face.slice(0, -1)))
        .toSorted((one, other) => one - other);
    const [first = 0] = ranks;
    return ranks.every((rank, index) => rank === first + index) && !faces[0]?.endsWith("z");
}

export function parseCalledGroup(notation: string): CalledGroup | null {
    const { rest = "", upToTaken = "" } =
        /^(?<upToTaken>\d+)'(?<rest>\d*[mpsz])$/.exec(notation)?.groups ?? {};
    const faces = parseTiles(upToTaken + rest);
    if (faces === null) {
        return null;
    }
    const taken = upToTaken.length - 1;
    const plain = faces.map(plainFace);
    const isSame = [3, 4].includes(faces.length) && new Set(plain).size === 1;
    const isTakenFromLeft = faces.length === 3 && taken === 0 && isSequence(plain);
    return isSame || isTakenFromLeft ? { faces, taken } : null;
}

function parseLine(notation: string): readonly (readonly TileFace[])[] | null {
    const groups = notation.split(" ").map(parseTiles);
    return groups.every((group) => group !== null) ? groups : null;
}

export function parseTileRow(notation: string): TileRow | null {
    const [own = "", calledNotation, ...moreCalled] = notation.split(" | ");
    const [held = "", drawnNotation, ...extra] = own.split(" + ");
    const [first = "", rest, ...more] = held.split(" / ");
    const start = parseLine(first);
    const end = rest === undefined ? [] : parseLine(rest);
    const drawn = drawnNotation === undefined ? [] : parseTiles(drawnNotation);
    const called = calledNotation?.split(" ").map(parseCalledGroup) ?? [];
    if (start === null || end === null || drawn === null || drawn.length > 1) {
        return null;
    }
    if (!called.every((group) => group !== null) || moreCalled.length > 0) {
        return null;
    }
    const isGrouped = first.includes(" ") || rest?.includes(" ") === true;
    if (extra.length > 0 || more.length > 0 || (isGrouped && drawn.length + called.length > 0)) {
        return null;
    }
    const groups = [...start, ...end];
    return {
        called,
        drawn: drawn[0] ?? null,
        tiles: groups.flat(),
        ...(isGrouped && { groupSizes: groups.map(({ length }) => length) }),
        ...(rest !== undefined && { wrap: start.flat().length }),
    };
}

export function parseDiscards(notation: string): TileDiscards | null {
    const [first = "", rest, ...more] = notation.split("'");
    const upToRiichi = parseTiles(first);
    const after = rest === undefined || rest === "" ? [] : parseTiles(rest);
    if (upToRiichi === null || after === null || more.length > 0) {
        return null;
    }
    return {
        faces: [...upToRiichi, ...after],
        riichi: rest === undefined ? null : upToRiichi.length - 1,
    };
}
