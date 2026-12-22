import { resultPageStages, roundEndPageAt } from "@/entities/table";

import { type StepEvent } from "./action-steps";
import { type NavigationIndex } from "./navigation-index";
import { type ReplayCursor, cursorRound, nextCursor, nextRoundCursor } from "./replay-cursor";
import { OBSERVED_RESULT_PRESENTATION, resultPanelWaitMs } from "./replay-result";

/** Whether autoplay runs: a view's state. */
export interface AutoplayState {
    readonly playing: boolean;
}

/** How long a stop shows before autoplay moves on. */
const STOP_MS = 800;

/** How long observe autoplay holds each page of a round's result before it moves on by itself. */
export const OBSERVE_RESULT_HOLD_MS = 4000;

const OBSERVE_READ_AFTER_STAGES_MS = 1000;

export interface ObservedResultHold {
    readonly readUntil: number;
    readonly turnsAt: number;
}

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

interface ShownResult {
    readonly at: number;
    readonly hold: ObservedResultHold | null;
}

/** When observe autoplay moves on from the cursor: at once, but off a result's page once read where a deal waits, else after its hold. */
export function observeMoveAt(
    nav: NavigationIndex,
    cursor: ReplayCursor,
    { at, hold }: ShownResult,
): number {
    if (hold === null) {
        return at;
    }
    const dealWaits = nextRoundCursor(nav, cursor) !== null;
    return Math.max(at, dealWaits ? hold.readUntil : hold.turnsAt);
}

export function hasUnreadResult(
    nav: NavigationIndex,
    cursor: ReplayCursor,
    { at, hold }: ShownResult,
): boolean {
    return hold !== null && (at < hold.readUntil || cursor.page < nav.stops[cursor.stop].pages - 1);
}

/**
 * Until when observe autoplay holds the cursor shown from `at`: with a deal waiting, a page of a round's result for the
 * time its stages take and a read, a page turned to and so settled as long; else for `OBSERVE_RESULT_HOLD_MS`. Both
 * count from the page showing, on the result's first page after the wait of an observed game's result.
 */
export function observedResultHold(
    nav: NavigationIndex,
    cursor: ReplayCursor,
    at: number,
): ObservedResultHold | null {
    const { result } = cursorRound(nav, cursor);
    if (result === null || !isResultStop(nav, cursor)) {
        return null;
    }
    const shownAt = at + resultPanelWaitMs(OBSERVED_RESULT_PRESENTATION, cursor.page === 0);
    const stages = resultPageStages(roundEndPageAt(result, cursor.page).page);
    const readMs = Math.min(stages.end + OBSERVE_READ_AFTER_STAGES_MS, OBSERVE_RESULT_HOLD_MS);
    return {
        readUntil: shownAt + readMs,
        turnsAt: shownAt + OBSERVE_RESULT_HOLD_MS,
    };
}
