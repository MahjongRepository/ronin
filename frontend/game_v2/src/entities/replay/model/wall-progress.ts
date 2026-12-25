import { entryAt } from "@/shared/lib";

import { type StepEvent } from "./action-steps";

const STARTING_HAND_SIZE = 13;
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

export type WallTileState =
    | { readonly kind: "untouched" }
    | { readonly kind: "taken"; readonly seat: number; readonly asReplacement: boolean }
    | { readonly kind: "retired" };

export interface WallTile {
    readonly tileId: number;
    readonly section: ShownWallSection;
    readonly state: WallTileState;
}

export interface WallRound {
    readonly wall: readonly number[];
    readonly seatCount: number;
    readonly eventsFromDeal: readonly StepEvent[];
}

export interface WallDraw {
    readonly tileId: number;
    readonly seat: number;
    readonly asReplacement: boolean;
}

function recordedDraws({ eventsFromDeal, wall }: WallRound): {
    readonly draws: WallDraw[];
    readonly everRetired: ReadonlySet<number>;
} {
    const liveSize = wall.length - DEAD_WALL_SIZE;
    const rinshan = new Set(wall.slice(liveSize, liveSize + RINSHAN_SIZE));
    const everRetired = new Set<number>();
    const draws: WallDraw[] = [];
    for (const event of eventsFromDeal) {
        if (event.type === "draw") {
            const asReplacement = rinshan.has(event.tileId) || everRetired.has(event.tileId);
            if (asReplacement) {
                everRetired.add(entryAt(wall, liveSize - 1 - everRetired.size, "wall tile"));
            }
            draws.push({ asReplacement, seat: event.seat, tileId: event.tileId });
        }
    }
    return { draws, everRetired };
}

function sectionAt(fromLiveEnd: number): ShownWallSection {
    if (fromLiveEnd < 0) {
        return "draws";
    }
    const fromIndicators = fromLiveEnd - RINSHAN_SIZE;
    if (fromIndicators < 0) {
        return "replacement_tiles";
    }
    return fromIndicators % 2 === 0 ? "dora_indicators" : "ura_dora_indicators";
}

export function wallProgress(round: WallRound): WallTile[] {
    const { seatCount, wall } = round;
    const liveSize = wall.length - DEAD_WALL_SIZE;
    const dealt = seatCount * STARTING_HAND_SIZE;
    const { draws, everRetired } = recordedDraws(round);
    const takers = new Map(draws.map((draw) => [draw.tileId, draw]));

    function stateOf(tileId: number): WallTileState {
        const draw = takers.get(tileId);
        if (draw !== undefined) {
            return { asReplacement: draw.asReplacement, kind: "taken", seat: draw.seat };
        }
        return { kind: everRetired.has(tileId) ? "retired" : "untouched" };
    }

    return wall.slice(dealt).map((tileId, afterDeal) => ({
        section: sectionAt(dealt + afterDeal - liveSize),
        state: stateOf(tileId),
        tileId,
    }));
}

const SETTLING_TYPES: ReadonlySet<StepEvent["type"]> = new Set([
    "draw",
    "meld",
    "nuki",
    "round_end",
]);

export function unsettledDraw(eventsSoFar: readonly StepEvent[]): number | null {
    const latest = eventsSoFar.findLast(({ type }) => SETTLING_TYPES.has(type));
    return latest?.type === "draw" ? latest.tileId : null;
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

export function drawsWithPossibleOnesAfterTheEnd(wholeRound: WallRound): WallDraw[] {
    const { eventsFromDeal, seatCount } = wholeRound;
    const recorded = recordedDraws(wholeRound).draws;
    const lastTurn = eventsFromDeal.findLast(
        (event) => event.type === "draw" || event.type === "discard",
    );
    if (lastTurn === undefined || !eventsFromDeal.some(({ type }) => type === "round_end")) {
        return recorded;
    }
    const possible = wallProgress(wholeRound)
        .filter(({ section, state }) => section === "draws" && state.kind === "untouched")
        .map(({ tileId }, turn) => ({
            asReplacement: false,
            seat: (lastTurn.seat + 1 + turn) % seatCount,
            tileId,
        }));
    return [...recorded, ...possible];
}
