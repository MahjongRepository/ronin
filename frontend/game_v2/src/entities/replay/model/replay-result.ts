import { type ResultPresentation, isWinCall, resultHoldMs } from "@/entities/table";

import { callsAt, stopAt } from "./navigation-index";
import { type LoadedReplay } from "./read-replay";
import { type ReplayCursor } from "./replay-cursor";

/** How an observed game's results show, at every stop: held, as live play's are. */
export const OBSERVED_RESULT_PRESENTATION: ResultPresentation = "held";

/**
 * How the result at the cursor shows: an observed game's as live play's (`OBSERVED_RESULT_PRESENTATION`); a saved
 * replay's stages only where a single step forward arrived (a key, a button, autoplay, the wheel), held after a win's
 * call, at once after a draw, which a stop of its own past the move that ended the round shows; a jump, a link or a
 * step back shows it settled.
 */
export function resultPresentationAt(
    source: Pick<LoadedReplay, "calls" | "navigation">,
    cursor: ReplayCursor,
    { observing, steppedOnto }: { readonly observing: boolean; readonly steppedOnto: boolean },
): ResultPresentation {
    if (observing) {
        return OBSERVED_RESULT_PRESENTATION;
    }
    if (!steppedOnto) {
        return "settled";
    }
    const calls = callsAt(source.calls, stopAt(source.navigation, cursor.stop).stateIndex);
    return calls.some(isWinCall) ? "held" : "staged";
}

/**
 * How long a result's page waits before its panel shows, where the panel `appears` with that page: a held result's
 * delay; none for a result shown at once or a page whose panel already shows.
 */
export function resultPanelWaitMs(presentation: ResultPresentation, appears: boolean): number {
    return appears ? (resultHoldMs(presentation) ?? 0) : 0;
}
