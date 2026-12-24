import { entryAt } from "@/shared/lib";

import { type StepEvent } from "./action-steps";

const DEAL_BATCHES = [4, 4, 4, 1] as const;
const DEAD_WALL_SIZE = 14;
const RINSHAN_SIZE = 4;

export const WALL_SECTIONS = ["deal", "draws", "dead_wall"] as const;

export type WallSection = (typeof WALL_SECTIONS)[number];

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
        return position < liveSize ? "draws" : "dead_wall";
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
