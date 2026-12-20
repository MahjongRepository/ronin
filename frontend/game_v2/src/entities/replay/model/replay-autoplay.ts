import { type StepEvent } from "./action-steps";
import { type NavigationIndex } from "./navigation-index";
import { type ReplayCursor, nextCursor, nextRoundCursor } from "./replay-cursor";
import { OBSERVED_RESULT_PRESENTATION, resultPanelWaitMs } from "./replay-result";

/** Whether autoplay runs: a view's state. */
export interface AutoplayState {
    readonly playing: boolean;
}

/** How long a stop shows before autoplay moves on. */
const STOP_MS = 800;

/** How long observe autoplay holds each page of a round's result before it moves on by itself. */
export const OBSERVE_RESULT_HOLD_MS = 4000;

/** A stop's share of `STOP_MS` by its move: a deal is read longer, a draw only leads to its discard. */
const STOP_SHARE: Partial<Readonly<Record<StepEvent["type"], number>>> = {
    draw: 0.5,
    round_started: 2,
};

function isResultStop(nav: NavigationIndex, cursor: ReplayCursor): boolean {
    const { round } = nav.stops[cursor.stop];
    return nav.rounds[round].resultStop === cursor.stop;
}

/**
 * Whether autoplay or a held button or key pauses at the cursor: on any page of a
 * round's result, and at the replay's last stop, so a result is read before the next deal.
 */
export function isPauseStop(nav: NavigationIndex, cursor: ReplayCursor): boolean {
    return isResultStop(nav, cursor) || cursor.stop === nav.stops.length - 1;
}

/** How long autoplay shows the cursor's stop of `replay` before it moves on. */
export function autoplayDelayMs(
    replay: { readonly events: readonly StepEvent[]; readonly navigation: NavigationIndex },
    cursor: ReplayCursor,
): number {
    const move = replay.events[replay.navigation.stops[cursor.stop].moveEntry]?.type;
    const share = move === undefined ? 1 : (STOP_SHARE[move] ?? 1);
    return STOP_MS * share;
}

/** Autoplay's next move from the cursor and whether it pauses there; null where it cannot go on. */
export function autoplayStep(
    nav: NavigationIndex,
    cursor: ReplayCursor,
): { readonly cursor: ReplayCursor; readonly pause: boolean } | null {
    const next = nextCursor(nav, cursor);
    return next === null ? null : { cursor: next, pause: isPauseStop(nav, next) };
}

/**
 * Where observe autoplay goes from the cursor shown: off a round's result to the next deal once that is there, whatever
 * pages are left, as the players left it too; else one move on. Null where nothing came after it yet.
 */
export function observeNextCursor(nav: NavigationIndex, cursor: ReplayCursor): ReplayCursor | null {
    const nextDeal = isResultStop(nav, cursor) ? nextRoundCursor(nav, cursor) : null;
    return nextDeal ?? nextCursor(nav, cursor);
}

/** When observe autoplay moves on to `next`: at once, but not off a round's result before its hold, save to a deal. */
export function observeMoveAt(nav: NavigationIndex, { at, heldUntil, next }: ObserveMove): number {
    const isDeal = nav.rounds[nav.stops[next.stop].round].firstStop === next.stop;
    return heldUntil === null || isDeal ? at : Math.max(at, heldUntil);
}

interface ObserveMove {
    readonly at: number;
    readonly heldUntil: number | null;
    readonly next: ReplayCursor;
}

/**
 * Until when observe autoplay holds the cursor shown from `at`: a page of a round's result `OBSERVE_RESULT_HOLD_MS`
 * once it can be read, after the wait of an observed game's result where its panel appears, on the result's first
 * page or on any page the board `opened` at; a later page keeps the panel already shown.
 */
export function observeHeldUntil(
    nav: NavigationIndex,
    cursor: ReplayCursor,
    { at, opened }: { readonly at: number; readonly opened: boolean },
): number | null {
    if (!isResultStop(nav, cursor)) {
        return null;
    }
    const appears = opened || cursor.page === 0;
    return at + resultPanelWaitMs(OBSERVED_RESULT_PRESENTATION, appears) + OBSERVE_RESULT_HOLD_MS;
}
