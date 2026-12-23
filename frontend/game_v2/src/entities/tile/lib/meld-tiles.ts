import { FOUR_PLAYER, type Seating, sidesApart } from "@/shared/game-mode";
import { type MeldType, tileType } from "@/shared/protocol";

import { RED_FIVES, type TileFace, tile136toString } from "./tile-utils";

interface MeldInputBase {
    readonly tileIds: readonly number[];
    readonly callerSeat: number;
    readonly fromSeat: number | null;
    readonly calledTileId: number | null;
}

/**
 * A meld as the table records it: its tile ids, who called it from whom, and which tile was called, and for an added
 * kan which tile was added from hand.
 */
export type MeldInput =
    | (MeldInputBase & {
          readonly meldType: Exclude<MeldType, "added_kan">;
          readonly addedTileId?: never;
      })
    | (MeldInputBase & { readonly meldType: "added_kan"; readonly addedTileId: number });

/**
 * A tile of a meld as it is laid: upright, sideways (the called tile, turned toward the seat it came from), face
 * down (a closed kan's ends), or an added kan's called tile with the added one stacked on it.
 */
export type MeldTile =
    | {
          readonly kind: "upright" | "sideways" | "facedown";
          readonly face: TileFace;
          readonly tileId?: number;
      }
    | {
          readonly kind: "stacked";
          readonly bottom: TileFace;
          readonly top: TileFace;
          readonly bottomId?: number;
          readonly topId?: number;
      };

interface SidewaysSource {
    readonly callerSeat: number;
    readonly fromSeat: number;
    readonly seating: Seating;
}

const FED_FROM_RIGHT = 1;
const FED_FROM_LEFT = 3;

function sidewaysPosition(
    { callerSeat, fromSeat, seating }: SidewaysSource,
    slotCount: number,
): number {
    const feederSide = sidesApart(seating, callerSeat, fromSeat);
    return feederSide === FED_FROM_RIGHT ? slotCount - 1 : FED_FROM_LEFT - feederSide;
}

interface LaidIn {
    readonly hasAkadora: boolean;
    readonly seating: Seating;
}

/** A chi is always fed by kamicha: its called tile sideways at the left, the other two in order after it. */
function chiTiles(input: MeldInput, hasAkadora: boolean): MeldTile[] {
    const calledId = input.calledTileId;
    if (calledId === null || !input.tileIds.includes(calledId)) {
        throw new Error("calledTileId is required for chi and must be one of its tiles");
    }
    const others = input.tileIds
        .filter((tileId) => tileId !== calledId)
        .toSorted((tileA, tileB) => tileType(tileA) - tileType(tileB));
    return [
        { face: tile136toString(calledId, hasAkadora), kind: "sideways", tileId: calledId },
        ...others.map((tileId): MeldTile => ({
            face: tile136toString(tileId, hasAkadora),
            kind: "upright",
            tileId,
        })),
    ];
}

function openMeldTiles(
    input: MeldInput,
    tileCount: number,
    { hasAkadora, seating }: LaidIn,
): MeldTile[] {
    if (input.fromSeat === null || input.calledTileId === null) {
        throw new Error(`fromSeat and calledTileId are required for ${input.meldType}`);
    }
    const pos = sidewaysPosition(
        { callerSeat: input.callerSeat, fromSeat: input.fromSeat, seating },
        tileCount,
    );
    const calledId = input.calledTileId;
    const otherTiles = input.tileIds.filter((id) => id !== calledId);
    let otherIdx = 0;
    return Array.from({ length: tileCount }, (_unused, idx): MeldTile =>
        idx === pos
            ? { face: tile136toString(calledId, hasAkadora), kind: "sideways", tileId: calledId }
            : uprightTileAt(otherTiles, otherIdx++, hasAkadora),
    );
}

/** A closed kan shows its middle two tiles, so a red five is laid there, never face down at an end. */
function closedKanTiles(input: MeldInput, hasAkadora: boolean): MeldTile[] {
    const redIds = hasAkadora ? input.tileIds.filter((tileId) => RED_FIVES.has(tileId)) : [];
    const plainIds = input.tileIds.filter((tileId) => !redIds.includes(tileId));
    const laidIds = [...plainIds.slice(0, 1), ...redIds, ...plainIds.slice(1)];
    return laidIds.map((tileId, idx) => ({
        face: tile136toString(tileId, hasAkadora),
        kind: idx === 0 || idx === 3 ? "facedown" : "upright",
        tileId,
    }));
}

function addedKanTiles(
    input: MeldInput & { readonly meldType: "added_kan" },
    { hasAkadora, seating }: LaidIn,
): MeldTile[] {
    if (input.fromSeat === null || input.calledTileId === null) {
        throw new Error("fromSeat and calledTileId are required for added_kan");
    }
    const pos = sidewaysPosition(
        { callerSeat: input.callerSeat, fromSeat: input.fromSeat, seating },
        3,
    );
    const calledId = input.calledTileId;
    const addedId = input.addedTileId;
    const otherTiles = input.tileIds.filter((id) => id !== addedId && id !== calledId);
    let otherIdx = 0;
    return Array.from({ length: 3 }, (_unused, idx): MeldTile =>
        idx === pos
            ? {
                  bottom: tile136toString(calledId, hasAkadora),
                  bottomId: calledId,
                  kind: "stacked",
                  top: tile136toString(addedId, hasAkadora),
                  topId: addedId,
              }
            : uprightTileAt(otherTiles, otherIdx++, hasAkadora),
    );
}

function uprightTileAt(tileIds: readonly number[], index: number, hasAkadora: boolean): MeldTile {
    const tileId = tileIds[index];
    if (tileId === undefined) {
        throw new RangeError(`No upright tile ${index} among a meld's ${tileIds.length}`);
    }
    return { face: tile136toString(tileId, hasAkadora), kind: "upright", tileId };
}

const FOUR_SIDES_TAKEN: Seating = { firstDealerSeat: 0, mode: FOUR_PLAYER };

/** The tiles a meld is laid as, left to right. */
export function meldTiles(
    input: MeldInput,
    hasAkadora = true,
    seating: Seating = FOUR_SIDES_TAKEN,
): MeldTile[] {
    const laidIn = { hasAkadora, seating };
    switch (input.meldType) {
        case "chi": {
            return chiTiles(input, hasAkadora);
        }
        case "pon": {
            return openMeldTiles(input, 3, laidIn);
        }
        case "open_kan": {
            return openMeldTiles(input, 4, laidIn);
        }
        case "closed_kan": {
            return closedKanTiles(input, hasAkadora);
        }
        case "added_kan": {
            return addedKanTiles(input, laidIn);
        }
    }
}
