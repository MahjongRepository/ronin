import { TILE_FACES, type TileFace, compareFaces, facesNotation } from "@ronin/shared/tile-faces";

import { type GameMode } from "@/game-modes";

const DEALT_TILES = 14;

function isRedFive(face: TileFace): boolean {
    return face.startsWith("0");
}

function wallCopies(face: TileFace): readonly TileFace[] {
    const redFive = TILE_FACES.find(
        (candidate) => isRedFive(candidate) && face === candidate.replace("0", "5"),
    );
    return [redFive ?? face, face, face, face];
}

function wallOf(mode: GameMode): readonly TileFace[] {
    const unused: readonly TileFace[] = mode.unusedFaces;
    return TILE_FACES.filter((face) => !isRedFive(face) && !unused.includes(face)).flatMap(
        wallCopies,
    );
}

function without(faces: readonly TileFace[], face: TileFace): readonly TileFace[] {
    const index = faces.indexOf(face);
    return faces.filter((_face, position) => position !== index);
}

function drawnFrom(wall: readonly TileFace[], count: number): readonly TileFace[] {
    const left = [...wall];
    return Array.from({ length: count }).flatMap(() =>
        left.splice(Math.floor(Math.random() * left.length), 1),
    );
}

function sortedNotation(held: readonly TileFace[], drawn: TileFace | null): string {
    return facesNotation(sortedFaces(held), drawn);
}

export function sortedFaces(faces: readonly TileFace[]): readonly TileFace[] {
    return faces.toSorted(compareFaces);
}

export function randomHandNotation(mode: GameMode): string {
    const dealt = drawnFrom(wallOf(mode), DEALT_TILES);
    return sortedNotation(dealt.slice(0, -1), dealt.at(-1) ?? null);
}

export function discardNotation(
    hand: readonly TileFace[],
    discard: TileFace,
    mode: GameMode,
): string {
    const [drawn = null] = drawnFrom(hand.reduce(without, wallOf(mode)), 1);
    return sortedNotation(without(hand, discard), drawn);
}

export function drawNotation(
    hand: readonly TileFace[],
    discard: TileFace | null,
    drawn: TileFace,
): string {
    return sortedNotation(discard === null ? hand : without(hand, discard), drawn);
}
