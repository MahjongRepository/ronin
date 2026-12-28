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
 * down (a closed kan's ends), or a kan's two sideways tiles stacked in one slot, which keeps it as long as a pon: the
 * called tile with the fourth on it, or a closed kan's middle two. An `added` kan's fourth lies head to foot against
 * the called one, which tells it from an open kan.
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
          readonly added: boolean;
      };

interface SidewaysSource {
    readonly callerSeat: number;
    readonly fromSeat: number;
    readonly seating: Seating;
}

/** The slots every meld lies in, so all of them are one length. */
export const MELD_SLOTS = 3;

function sidewaysPosition({ callerSeat, fromSeat, seating }: SidewaysSource): number {
    return MELD_SLOTS - sidesApart(seating, callerSeat, fromSeat);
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

function stackedTiles(
    bottomId: number,
    topId: number,
    { added, hasAkadora }: { readonly added: boolean; readonly hasAkadora: boolean },
): MeldTile {
    return {
        added,
        bottom: tile136toString(bottomId, hasAkadora),
        bottomId,
        kind: "stacked",
        top: tile136toString(topId, hasAkadora),
        topId,
    };
}

/** An open meld's called tile sideways on its feeder's side, a kan's fourth tile (`stackedId`) stacked on it. */
function openMeldTiles(
    input: MeldInput,
    { hasAkadora, seating }: LaidIn,
    stackedId?: number,
): MeldTile[] {
    if (input.fromSeat === null || input.calledTileId === null) {
        throw new Error(`fromSeat and calledTileId are required for ${input.meldType}`);
    }
    const pos = sidewaysPosition({
        callerSeat: input.callerSeat,
        fromSeat: input.fromSeat,
        seating,
    });
    const calledId = input.calledTileId;
    const otherTiles = input.tileIds.filter((id) => id !== calledId && id !== stackedId);
    const called: MeldTile =
        stackedId === undefined
            ? { face: tile136toString(calledId, hasAkadora), kind: "sideways", tileId: calledId }
            : stackedTiles(calledId, stackedId, {
                  added: input.meldType === "added_kan",
                  hasAkadora,
              });
    let otherIdx = 0;
    return Array.from({ length: MELD_SLOTS }, (_unused, idx): MeldTile =>
        idx === pos ? called : uprightTileAt(otherTiles, otherIdx++, hasAkadora),
    );
}

/** A closed kan shows its middle two tiles, so a red five is laid there, never face down at an end. */
function closedKanTiles(input: MeldInput, hasAkadora: boolean): MeldTile[] {
    const redIds = hasAkadora ? input.tileIds.filter((tileId) => RED_FIVES.has(tileId)) : [];
    const plainIds = input.tileIds.filter((tileId) => !redIds.includes(tileId));
    const [first, bottom, top, last] = [...plainIds.slice(0, 1), ...redIds, ...plainIds.slice(1)];
    if (first === undefined || bottom === undefined || top === undefined || last === undefined) {
        throw new RangeError(`A closed kan needs four tiles, not ${input.tileIds.length}`);
    }
    return [
        { face: tile136toString(first, hasAkadora), kind: "facedown", tileId: first },
        stackedTiles(bottom, top, { added: false, hasAkadora }),
        { face: tile136toString(last, hasAkadora), kind: "facedown", tileId: last },
    ];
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
            return openMeldTiles(input, laidIn);
        }
        case "open_kan": {
            return openMeldTiles(
                input,
                laidIn,
                input.tileIds.findLast((tileId) => tileId !== input.calledTileId),
            );
        }
        case "closed_kan": {
            return closedKanTiles(input, hasAkadora);
        }
        case "added_kan": {
            return openMeldTiles(input, laidIn, input.addedTileId);
        }
    }
}
