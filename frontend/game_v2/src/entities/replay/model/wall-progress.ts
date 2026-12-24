import { entryAt } from "@/shared/lib";

import { type StepEvent } from "./action-steps";

const DEAL_BATCHES = [4, 4, 4, 1] as const;
const DEAD_WALL_SIZE = 14;
const RINSHAN_SIZE = 4;
const SANMA_SEATS = 3;
const SANMA_REPLACEMENTS_FROM_LIVE_WALL = 4;

export const SHOWN_WALL_SECTIONS = [
    "draws",
    "replacement_tiles",
    "dora_indicators",
    "ura_dora_indicators",
] as const;

export type ShownWallSection = (typeof SHOWN_WALL_SECTIONS)[number];

export type WallSection = ShownWallSection | "deal";

export type WallTileState =
    | { readonly kind: "untouched" }
    | { readonly kind: "taken"; readonly seat: number }
    | { readonly kind: "retired" };

export interface WallTile {
    readonly tileId: number;
    readonly section: WallSection;
    readonly state: WallTileState;
}

export interface WallRound {
    readonly wall: readonly number[];
    readonly dealerSeat: number;
    readonly seatCount: number;
    readonly eventsFromDeal: readonly StepEvent[];
}

function dealtSeats({ dealerSeat, seatCount }: WallRound): number[] {
    const turnOrder = Array.from(
        { length: seatCount },
        (_unused, turn) => (dealerSeat + turn) % seatCount,
    );
    return DEAL_BATCHES.flatMap((size) =>
        turnOrder.flatMap((seat) => Array.from({ length: size }, () => seat)),
    );
}

export function wallProgress(round: WallRound): WallTile[] {
    const { eventsFromDeal, wall } = round;
    const liveSize = wall.length - DEAD_WALL_SIZE;
    const rinshan = new Set(wall.slice(liveSize, liveSize + RINSHAN_SIZE));
    const dealt = dealtSeats(round);
    const takers = new Map(
        dealt.map((seat, position) => [entryAt(wall, position, "wall tile"), seat]),
    );
    const everRetired = new Set<number>();
    for (const event of eventsFromDeal) {
        if (event.type === "draw") {
            if (rinshan.has(event.tileId) || everRetired.has(event.tileId)) {
                everRetired.add(entryAt(wall, liveSize - 1 - everRetired.size, "wall tile"));
            }
            takers.set(event.tileId, event.seat);
        }
    }

    function sectionAt(position: number): WallSection {
        if (position < dealt.length) {
            return "deal";
        }
        if (position < liveSize) {
            return "draws";
        }
        const fromIndicators = position - liveSize - RINSHAN_SIZE;
        if (fromIndicators < 0) {
            return "replacement_tiles";
        }
        return fromIndicators % 2 === 0 ? "dora_indicators" : "ura_dora_indicators";
    }

    function stateOf(tileId: number): WallTileState {
        const seat = takers.get(tileId);
        if (seat !== undefined) {
            return { kind: "taken", seat };
        }
        return { kind: everRetired.has(tileId) ? "retired" : "untouched" };
    }

    return wall.map((tileId, position) => ({
        section: sectionAt(position),
        state: stateOf(tileId),
        tileId,
    }));
}

export function replacementsFromLiveWall({
    seatCount,
    wall,
}: Pick<WallRound, "seatCount" | "wall">): readonly number[] {
    const liveSize = wall.length - DEAD_WALL_SIZE;
    return seatCount === SANMA_SEATS
        ? wall.slice(liveSize - SANMA_REPLACEMENTS_FROM_LIVE_WALL, liveSize).toReversed()
        : [];
}

export interface WallDraw {
    readonly tileId: number;
    readonly seat: number;
}

export function drawsWithPossibleOnesAfterTheEnd(wholeRound: WallRound): WallDraw[] {
    const { eventsFromDeal, seatCount } = wholeRound;
    const recorded = eventsFromDeal.flatMap((event) =>
        event.type === "draw" ? [{ seat: event.seat, tileId: event.tileId }] : [],
    );
    const lastTurn = eventsFromDeal.findLast(
        (event) => event.type === "draw" || event.type === "discard",
    );
    if (lastTurn === undefined || !eventsFromDeal.some(({ type }) => type === "round_end")) {
        return recorded;
    }
    const possible = wallProgress(wholeRound)
        .filter(({ section, state }) => section === "draws" && state.kind === "untouched")
        .map(({ tileId }, turn) => ({ seat: (lastTurn.seat + 1 + turn) % seatCount, tileId }));
    return [...recorded, ...possible];
}
