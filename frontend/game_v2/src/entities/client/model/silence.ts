import { MAX_SEATS, type TimerSettings } from "@/shared/protocol";
import { DEFAULT_SERVER_SILENCE_LIMIT_MS } from "@/shared/websocket";

import { type LiveClient } from "./types";

const MS_PER_SECOND = 1000;

/**
 * The most results one round end can show, each waited out for the timer settings' round advance timeout (`ra`, per
 * result shown): one per winner of a discard, at most every seat but the discarder's, whatever the game's double ron
 * setting allows. The limit covers a round end the client may never have read (out of step), so it takes this bound
 * rather than the timeout a round end names.
 */
const MAX_RESULTS_SHOWN = MAX_SEATS - 1;

/** What late timers and a slow network may add to the longest wait before the server speaks again. */
const SILENCE_MARGIN_MS = 25_000;

function longestWaitSeconds(timer: TimerSettings, returnWaitSeconds: number | null): number {
    return Math.max(
        2 * timer.baseTurnSeconds + timer.maxBankSeconds,
        timer.roundAdvanceTimeoutSeconds * MAX_RESULTS_SHOWN,
        timer.gameStartConfirmSeconds,
        returnWaitSeconds ?? 0,
    );
}

/**
 * How long the client's socket waits for a silent server before it takes the connection for lost: the longest wait
 * the server names plus a margin for late timers, the game's timer settings once it started and a restored game's wait
 * for its players, before that the pending game's wait for its players that the seat's `game_joined` names. Before
 * either, the socket's own default holds, while the server answers the identity message, which it does at once.
 */
export function serverSilenceLimitMs(state: LiveClient): number {
    const { pendingGameSeconds, returnWaitSeconds, timer } = state;
    const waitSeconds =
        timer === null ? pendingGameSeconds : longestWaitSeconds(timer, returnWaitSeconds);
    return waitSeconds === null
        ? DEFAULT_SERVER_SILENCE_LIMIT_MS
        : waitSeconds * MS_PER_SECOND + SILENCE_MARGIN_MS;
}
