import { settledWaits } from "@/entities/table/lib/seat-waits";
import { type DiscardRecord, type PlayerState } from "@/entities/table/model/types";
import { tileType } from "@/shared/protocol";

type MissedWin = Pick<PlayerState, "hasMissedWin" | "passedKinds">;

type FuritenHand = Pick<PlayerState, "drawnTileId" | "melds" | "tiles"> &
    MissedWin & { readonly discards: readonly Pick<DiscardRecord, "tileId">[] };

export function missedWin(
    waits: readonly number[],
    { hasMissedWin, passedKinds }: MissedWin,
): boolean {
    return hasMissedWin || waits.some((kind) => passedKinds.includes(kind));
}

export function settleMissedWin(player: PlayerState): MissedWin {
    return { hasMissedWin: missedWin(settledWaits(player), player), passedKinds: [] };
}

function hidesRiichiWaits({ concealedCount, isRiichi }: PlayerState): boolean {
    return isRiichi && concealedCount > 0;
}

export function settleMissedWinUnlessRiichiWaitsHidden(player: PlayerState): MissedWin {
    const { hasMissedWin, passedKinds } = player;
    return hidesRiichiWaits(player) ? { hasMissedWin, passedKinds } : settleMissedWin(player);
}

export function isFuriten(
    waits: readonly number[],
    hand: Pick<FuritenHand, "discards" | keyof MissedWin>,
): boolean {
    return (
        waits.length > 0 &&
        (missedWin(waits, hand) ||
            hand.discards.some(({ tileId }) => waits.includes(tileType(tileId))))
    );
}

/** The server's furiten flag for the live viewer's seat, with whether that seat is in riichi. */
export interface ServerFuriten {
    readonly isRiichi: boolean;
    readonly isFuriten: boolean;
}

/**
 * The live viewer's furiten on `waits`: `isFuriten`'s, or the server's flag while in riichi. The flag is the furiten
 * last shown to the seat, so it outlives the passes a reconnect's snapshot leaves out; it is sent only while the round
 * goes on, so only a riichi hand's, whose waits and furiten hold to the round's end, still holds after its own discard.
 */
export function isViewerFuriten(
    waits: readonly number[],
    hand: Pick<FuritenHand, "discards" | keyof MissedWin>,
    server: ServerFuriten,
): boolean {
    return waits.length > 0 && ((server.isRiichi && server.isFuriten) || isFuriten(waits, hand));
}

export function handAfterDiscard(player: PlayerState, discarded: number): FuritenHand {
    return {
        discards: [...player.discards, { tileId: discarded }],
        drawnTileId: null,
        hasMissedWin: player.isRiichi && missedWin(settledWaits(player), player),
        melds: player.melds,
        passedKinds: [],
        tiles: player.tiles.filter((tileId) => tileId !== discarded),
    };
}
