import { CLOSE_CODE, SESSION_ERROR_CODE } from "@/shared/protocol";

import { type RetryKind, type TerminalCloseCode } from "./types";

/**
 * Closes after which the client must not reconnect (`docs/architecture.md`, Game client contract): another
 * socket of the seat took it over, or the server kicked the seat. The session ends on the page, saying why. Every
 * other close is retried, a 1000 `game_ended` included, so a client that missed the game end is refused on the
 * reconnect and says so.
 */
const TERMINAL_CLOSE_CODES: ReadonlySet<number> = new Set<TerminalCloseCode>([
    CLOSE_CODE.INVALID_GAME_ACTION,
    CLOSE_CODE.REPLACED_BY_NEW_CONNECTION,
]);

/**
 * Session errors that mean this ticket will never hold the seat again: the session ends on the page, saying why,
 * and forgets the handoff, so a reload asks the lobby for the player's game afresh.
 */
const REFUSAL_CODES: ReadonlySet<string> = new Set([
    SESSION_ERROR_CODE.INTERNAL_ERROR,
    SESSION_ERROR_CODE.INVALID_TICKET,
    SESSION_ERROR_CODE.JOIN_GAME_NOT_FOUND,
    SESSION_ERROR_CODE.JOIN_GAME_NO_SESSION,
    SESSION_ERROR_CODE.NOT_IN_GAME,
    SESSION_ERROR_CODE.RECONNECT_ALREADY_ACTIVE,
    SESSION_ERROR_CODE.RECONNECT_GAME_MISMATCH,
    SESSION_ERROR_CODE.RECONNECT_NO_SESSION,
]);

/**
 * Session errors that refuse only this one identity message, so the session sends it again after a session retry.
 * Of the errors that are not refusals, only the rate limit can answer a JOIN_GAME or RECONNECT the client sends
 * well formed, once per socket: `already_in_game` needs a second identity message on a bound socket and
 * `game_not_started` a game action or a resync request (`backend/game/internal/session`). A rate limit of the
 * client's own outstanding resync request never reaches the session (`entities/client`, Desync).
 */
const RESENDABLE_CODES: ReadonlySet<string> = new Set([SESSION_ERROR_CODE.RATE_LIMITED]);

/**
 * Session errors that answer a request other than the identity message and refuse nothing: `game_not_started` refuses
 * only a game action or a resync request (`backend/game/internal/session`). `not_in_game` answers a resync request
 * too, but it is a refusal, which an identifying session takes before asking this. Every other one it gets answers its
 * JOIN_GAME or RECONNECT.
 */
const NON_IDENTITY_CODES: ReadonlySet<string> = new Set([SESSION_ERROR_CODE.GAME_NOT_STARTED]);

interface RetryBudget {
    readonly maxAttempts: number;
    /** The wait before each attempt, the last one's for every attempt after it. */
    readonly delaysMs: readonly number[];
}

/**
 * A socket is retried often, since a network that comes back without an `online` event is found only by trying, and long,
 * fifteen minutes of waits, since a spent budget ends the page.
 */
const RETRY_BUDGETS: Readonly<Record<RetryKind, RetryBudget>> = {
    session: { delaysMs: [1000, 2000, 4000, 8000, 15_000], maxAttempts: 15 },
    transport: { delaysMs: [1000, 1000, 2000, 4000, 5000], maxAttempts: 183 },
};

/**
 * How long a seat must have been held for its loss to be retried at once: the seat's AI plays the player's own turn a
 * moment after a drop, but a server that keeps closing the seat's sockets must not be reconnected to in a loop.
 */
export const SETTLED_SEAT_MS = 5000;

/**
 * The least time between two returns of the browser that each hurry the search, so a flapping network or a page shown
 * and hidden in turn never reconnects faster than the backoff's first steps.
 */
const HURRY_INTERVAL_MS = 5000;

/**
 * How long a socket may take to open before the attempt counts as a failed connection: the silence watchdog only
 * watches an open socket, so one that never opens would otherwise hang the page.
 */
export const CONNECT_TIMEOUT_MS = 10_000;

/** How long an attempt may have been opening when the browser returns and still be on the network it returned to. */
export const STALE_ATTEMPT_MS = 2000;

/** How long a socket may take to open before the player is told the game is out of reach; the attempt goes on. */
export const CONNECT_NOTICE_MS = 3500;

/**
 * The waits before each automatic retry of a lobby lookup that failed (a lobby restarting, a network blip); once
 * they are spent the page says so and offers a reload.
 */
const LOOKUP_RETRY_DELAYS_MS: readonly number[] = [2000];

export function isTerminalClose(code: number): code is TerminalCloseCode {
    return TERMINAL_CLOSE_CODES.has(code);
}

export function isRefusal(code: string): boolean {
    return REFUSAL_CODES.has(code);
}

export function isResendable(code: string): boolean {
    return RESENDABLE_CODES.has(code);
}

/** Whether a session error an identifying session gets answers its identity message. */
export function answersIdentity(code: string): boolean {
    return !NON_IDENTITY_CODES.has(code);
}

export function isSettledSeat(heldFrom: number, at: number): boolean {
    return at - heldFrom >= SETTLED_SEAT_MS;
}

/** The delay before a retry's numbered attempt (1-based), or null once its budget is spent. */
export function retryDelayMs(kind: RetryKind, attempt: number): number | null {
    const budget = RETRY_BUDGETS[kind];
    if (attempt > budget.maxAttempts) {
        return null;
    }
    const { delaysMs } = budget;
    return delaysMs[attempt - 1] ?? delaysMs.at(-1) ?? null;
}

/** Whether the browser's return may hurry the search for the seat, last hurried at `hurriedAt`. */
export function mayHurry(hurriedAt: number | null, at: number): boolean {
    return hurriedAt === null || at - hurriedAt >= HURRY_INTERVAL_MS;
}

/** The delay before the lobby lookup's numbered retry (1-based), or null once its retries are spent. */
export function lookupRetryDelayMs(attempt: number): number | null {
    return LOOKUP_RETRY_DELAYS_MS[attempt - 1] ?? null;
}
