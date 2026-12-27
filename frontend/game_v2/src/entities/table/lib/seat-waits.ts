import { type PlayerState, type TableState } from "@/entities/table/model/types";
import { countKinds, waits } from "@/entities/tile";
import { tileTypeCopies } from "@/shared/protocol";

/**
 * The tiles open to whoever sees the hands of `handSeats`: the dora indicators, every meld and river, those hands. The
 * latest discard of a hand not among them counts once it settles: at the next draw, a call or the round's end.
 */
export function seenTiles(
    {
        doraIndicators,
        lastDiscardSeat,
        players,
    }: Pick<TableState, "doraIndicators" | "lastDiscardSeat" | "players">,
    handSeats: readonly number[],
): ReadonlySet<number> {
    const unsettled =
        lastDiscardSeat === null || handSeats.includes(lastDiscardSeat)
            ? undefined
            : players.find((player) => player.seat === lastDiscardSeat)?.discards.at(-1)?.tileId;
    const seen = new Set([
        ...doraIndicators,
        ...players.flatMap((player) => [
            ...(handSeats.includes(player.seat) ? player.tiles : []),
            ...player.melds.flatMap((meld) => meld.tileIds),
            ...player.norths,
            ...player.discards.map((discard) => discard.tileId),
        ]),
    ]);
    if (unsettled !== undefined) {
        seen.delete(unsettled);
    }
    return seen;
}

export function copiesLeft(kind: number, seen: ReadonlySet<number>): number {
    return tileTypeCopies(kind).filter((tileId) => !seen.has(tileId)).length;
}

const REMEMBERED_HANDS = 32;
const rememberedWaits = new Map<string, readonly number[]>();

function rememberedWaitsOf(
    closed: readonly number[],
    melded: readonly number[],
): readonly number[] {
    const hand = `${closed.join("")}|${melded.join("")}`;
    const kinds = rememberedWaits.get(hand) ?? waits(closed, melded);
    rememberedWaits.delete(hand);
    rememberedWaits.set(hand, kinds);
    for (const oldest of rememberedWaits.keys()) {
        if (rememberedWaits.size <= REMEMBERED_HANDS) {
            break;
        }
        rememberedWaits.delete(oldest);
    }
    return kinds;
}

export function settledWaits({
    drawnTileId,
    melds,
    tiles,
}: Pick<PlayerState, "drawnTileId" | "melds" | "tiles">): readonly number[] {
    const held = tiles.filter((tileId) => tileId !== drawnTileId);
    if (held.length % 3 !== 1) {
        return [];
    }
    return rememberedWaitsOf(countKinds(held), countKinds(melds.flatMap((meld) => meld.tileIds)));
}
