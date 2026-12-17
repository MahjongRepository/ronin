import { type TileFace, compareFaces, facesNotation, tile136toString } from "@/entities/tile";

export type RandomSource = () => number;

const WALL_TILES = 136;
const RANDOM_HAND_TILES = 14;

export function sortedFaces(faces: readonly TileFace[]): TileFace[] {
    return faces.toSorted(compareFaces);
}

function withoutFace(hand: readonly TileFace[], face: TileFace): TileFace[] {
    const index = hand.indexOf(face);
    return hand.filter((_held, position) => position !== index);
}

function wallBeyond(hand: readonly TileFace[]): TileFace[] {
    const wall = Array.from({ length: WALL_TILES }, (_unused, id) => tile136toString(id, true));
    return hand.reduce<TileFace[]>(
        (left, face) => (left.includes(face) ? withoutFace(left, face) : left),
        wall,
    );
}

export function discardNotation(
    hand: readonly TileFace[],
    face: TileFace,
    random: RandomSource,
): string {
    const wall = wallBeyond(hand);
    const drawn = wall[Math.floor(random() * wall.length)];
    return facesNotation(sortedFaces(withoutFace(hand, face)), drawn);
}

export function drawNotation(
    hand: readonly TileFace[],
    discard: TileFace | null,
    tile: TileFace,
): string {
    const held = discard === null ? hand : withoutFace(hand, discard);
    return facesNotation(sortedFaces(held), tile);
}

export function sameKind(first: string, second: string): boolean {
    return first.replace(/^0/u, "5") === second.replace(/^0/u, "5");
}

export function alignedKinds(improving: readonly (readonly TileFace[])[]): TileFace[] {
    return sortedFaces([...new Set(improving.flat())]);
}

export function randomHandNotation(random: RandomSource): string {
    const ids = Array.from({ length: WALL_TILES }, (_unused, id) => id);
    for (let index = ids.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        const picked = ids[swap];
        ids[swap] = ids[index];
        ids[index] = picked;
    }
    const faces = ids.slice(0, RANDOM_HAND_TILES).map((id) => tile136toString(id, true));
    return facesNotation(sortedFaces(faces.slice(0, -1)), faces[RANDOM_HAND_TILES - 1]);
}
