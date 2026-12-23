import { type TileFace, compareFaces, facesNotation, tile136toString } from "@/entities/tile";
import { type GameMode } from "@/shared/game-mode";
import { entryAt } from "@/shared/lib";
import { tileType } from "@/shared/protocol";

export type RandomSource = () => number;

type WallMode = Pick<GameMode, "tileKinds">;

export interface WallDraw {
    readonly mode: WallMode;
    readonly random: RandomSource;
}

const TILE_IDS = 136;
const RANDOM_HAND_TILES = 14;

export function sortedFaces(faces: readonly TileFace[]): TileFace[] {
    return faces.toSorted(compareFaces);
}

function withoutFace(hand: readonly TileFace[], face: TileFace): TileFace[] {
    const index = hand.indexOf(face);
    return hand.filter((_held, position) => position !== index);
}

function wallIds({ tileKinds }: WallMode): number[] {
    return Array.from({ length: TILE_IDS }, (_unused, id) => id).filter((id) =>
        tileKinds.includes(tileType(id)),
    );
}

function wallBeyond(hand: readonly TileFace[], mode: WallMode): TileFace[] {
    const wall = wallIds(mode).map((id) => tile136toString(id, true));
    return hand.reduce<TileFace[]>(
        (left, face) => (left.includes(face) ? withoutFace(left, face) : left),
        wall,
    );
}

export function discardNotation(
    hand: readonly TileFace[],
    face: TileFace,
    { mode, random }: WallDraw,
): string {
    const wall = wallBeyond(hand, mode);
    const drawn = entryAt(wall, Math.floor(random() * wall.length), "wall tile");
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

export function randomHandNotation({ mode, random }: WallDraw): string {
    const ids = wallIds(mode);
    for (let index = ids.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        const picked = entryAt(ids, swap, "tile");
        ids[swap] = entryAt(ids, index, "tile");
        ids[index] = picked;
    }
    const faces = ids.slice(0, RANDOM_HAND_TILES).map((id) => tile136toString(id, true));
    return facesNotation(
        sortedFaces(faces.slice(0, -1)),
        entryAt(faces, RANDOM_HAND_TILES - 1, "tile"),
    );
}
