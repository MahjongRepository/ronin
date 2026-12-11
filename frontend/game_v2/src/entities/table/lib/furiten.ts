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
