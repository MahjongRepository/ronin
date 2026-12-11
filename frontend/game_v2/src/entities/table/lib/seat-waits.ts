import { type PlayerState, type TableState } from "@/entities/table/model/types";
import { countKinds, waits } from "@/entities/tile";
import { tileTypeCopies } from "@/shared/protocol";

export function seenTiles(
    { doraIndicators, players }: Pick<TableState, "doraIndicators" | "players">,
    seat: number,
): ReadonlySet<number> {
    return new Set([
        ...doraIndicators,
        ...players.flatMap((player) => [
            ...(player.seat === seat ? player.tiles : []),
            ...player.melds.flatMap((meld) => meld.tileIds),
            ...player.discards.map((discard) => discard.tileId),
        ]),
    ]);
}

export function copiesLeft(kind: number, seen: ReadonlySet<number>): number {
    return tileTypeCopies(kind).filter((tileId) => !seen.has(tileId)).length;
}

export function settledWaits({
    drawnTileId,
    melds,
    tiles,
}: Pick<PlayerState, "drawnTileId" | "melds" | "tiles">): number[] {
    const held = tiles.filter((tileId) => tileId !== drawnTileId);
    if (held.length % 3 !== 1) {
        return [];
    }
    return waits(countKinds(held), countKinds(melds.flatMap((meld) => meld.tileIds)));
}
