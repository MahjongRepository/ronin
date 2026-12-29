import { type TileFace, isTileFace, plainFace } from "@ronin/shared/tile-faces";

export interface CalledGroup {
    readonly faces: readonly TileFace[];
    readonly taken: number | null;
}

export interface TileRow {
    readonly called: readonly CalledGroup[];
    readonly drawn: TileFace | null;
    readonly groupSizes?: readonly number[];
    readonly offered: TileFace | null;
    readonly tiles: readonly TileFace[];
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

function parseClosedKan(notation: string): CalledGroup | null {
    const faces = parseTiles(notation);
    return faces?.length === 4 && new Set(faces.map(plainFace)).size === 1
        ? { faces, taken: null }
        : null;
}

export function parseCalledGroup(notation: string): CalledGroup | null {
    if (!notation.includes("'")) {
        return parseClosedKan(notation);
    }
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
    const [held = "", sign, lastNotation, ...extra] = own.split(/ (?<sign>[+^]) /);
    const groups = parseLine(held);
    const last = lastNotation === undefined ? [] : parseTiles(lastNotation);
    const called = calledNotation?.split(" ").map(parseCalledGroup) ?? [];
    if (groups === null || last === null || last.length > 1) {
        return null;
    }
    if (!called.every((group) => group !== null) || moreCalled.length > 0) {
        return null;
    }
    const isGrouped = groups.length > 1;
    if (extra.length > 0 || (isGrouped && last.length + called.length > 0)) {
        return null;
    }
    const [face = null] = last;
    return {
        called,
        drawn: sign === "+" ? face : null,
        offered: sign === "^" ? face : null,
        tiles: groups.flat(),
        ...(isGrouped && { groupSizes: groups.map(({ length }) => length) }),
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
