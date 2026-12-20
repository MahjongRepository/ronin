import { FOUR_PLAYER, type GameMode } from "@/shared/game-mode";
import { type MeldType, seatDistance, tileType } from "@/shared/protocol";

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
    readonly mode: GameMode;
}

function sidewaysPosition(
    { callerSeat, fromSeat, mode }: SidewaysSource,
    slotCount: number,
): number {
    const distance = seatDistance(callerSeat, fromSeat, mode);
    const kamichaDistance = mode.seatCount - 1;
    return distance === 1 ? slotCount - 1 : kamichaDistance - distance;
}

interface LaidIn {
    readonly hasAkadora: boolean;
    readonly mode: GameMode;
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
    { hasAkadora, mode }: LaidIn,
): MeldTile[] {
    if (input.fromSeat === null || input.calledTileId === null) {
        throw new Error(`fromSeat and calledTileId are required for ${input.meldType}`);
    }
    const pos = sidewaysPosition(
        { callerSeat: input.callerSeat, fromSeat: input.fromSeat, mode },
        tileCount,
    );
    const calledId = input.calledTileId;
    const otherTiles = input.tileIds.filter((id) => id !== calledId);
    let otherIdx = 0;
    return Array.from({ length: tileCount }, (_unused, idx): MeldTile =>
        idx === pos
            ? { face: tile136toString(calledId, hasAkadora), kind: "sideways", tileId: calledId }
            : toUprightTile(otherTiles[otherIdx++], hasAkadora),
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
    { hasAkadora, mode }: LaidIn,
): MeldTile[] {
    if (input.fromSeat === null || input.calledTileId === null) {
        throw new Error("fromSeat and calledTileId are required for added_kan");
    }
    const pos = sidewaysPosition(
        { callerSeat: input.callerSeat, fromSeat: input.fromSeat, mode },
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
            : toUprightTile(otherTiles[otherIdx++], hasAkadora),
    );
}

function toUprightTile(tileId: number, hasAkadora: boolean): MeldTile {
    return { face: tile136toString(tileId, hasAkadora), kind: "upright", tileId };
}

/** The tiles a meld is laid as, left to right. */
export function meldTiles(
    input: MeldInput,
    hasAkadora = true,
    mode: GameMode = FOUR_PLAYER,
): MeldTile[] {
    const laidIn = { hasAkadora, mode };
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
