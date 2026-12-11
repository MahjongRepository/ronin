import { type DiscardRecord, type PlayerState } from "@/entities/table/model/types";
import { tileType } from "@/shared/protocol";

type FuritenHand = Pick<PlayerState, "drawnTileId" | "melds" | "passedKinds" | "tiles"> & {
    readonly discards: readonly Pick<DiscardRecord, "tileId">[];
};

export function isFuriten(
    waits: readonly number[],
    { discards, passedKinds }: Pick<FuritenHand, "discards" | "passedKinds">,
): boolean {
    return waits.some(
        (kind) =>
            passedKinds.includes(kind) || discards.some(({ tileId }) => tileType(tileId) === kind),
    );
}

export function handAfterDiscard(player: PlayerState, discarded: number): FuritenHand {
    return {
        discards: [...player.discards, { tileId: discarded }],
        drawnTileId: null,
        melds: player.melds,
        passedKinds: player.isRiichi ? player.passedKinds : [],
        tiles: player.tiles.filter((tileId) => tileId !== discarded),
    };
}
