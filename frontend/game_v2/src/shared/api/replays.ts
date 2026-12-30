import { z } from "zod/mini";

import { type CancelTimer } from "@/shared/clock";
import { REPLAY_VERSION } from "@/shared/protocol";

import { requestWithDeadline } from "./request-deadline";

/** A replay's binary records, or the HTTP status the server refused it with. */
export type ReplayFetch =
    | { readonly ok: true; readonly content: Uint8Array }
    | { readonly ok: false; readonly status: number };

/** Fetch a replay; rejects on a network failure or a timeout, and with an `AbortError` once `signal` aborts. */
export type LoadReplay = (gameId: string, signal: AbortSignal) => Promise<ReplayFetch>;

const HTTP_NOT_FOUND = 404;

const STORED_REPLAYS_REVISION = 1;

/**
 * The waits before asking again for a replay the server has not stored yet: the game end reaches the players before
 * the server saves it (`docs/architecture.md`, Replays), so a link from the game's end may race it.
 */
export const REPLAY_NOT_FOUND_RETRY_MS = [500, 1000, 2000] as const;

/** How long one replay request may take, its body included, before it fails as a `TimeoutError`. */
export const REPLAY_REQUEST_TIMEOUT_MS = 30_000;

async function requestReplay(url: string, signal: AbortSignal): Promise<ReplayFetch> {
    const response = await fetch(url, { signal });
    if (!response.ok) {
        return { ok: false, status: response.status };
    }
    return { content: new Uint8Array(await response.arrayBuffer()), ok: true };
}

/**
 * Fetch a replay; rejects on a network failure, with a `TimeoutError` once `REPLAY_REQUEST_TIMEOUT_MS` passes without
 * the whole replay, and with an `AbortError` once `signal` aborts.
 */
export function fetchReplay(gameId: string, signal: AbortSignal): Promise<ReplayFetch> {
    const query = `v=${encodeURIComponent(REPLAY_VERSION)}&revision=${STORED_REPLAYS_REVISION}`;
    const url = `/api/replays/${encodeURIComponent(gameId)}?${query}`;
    return requestWithDeadline(
        (bounded) => requestReplay(url, bounded),
        signal,
        REPLAY_REQUEST_TIMEOUT_MS,
    );
}

const observeAddressSchema = z.object({ ws_url: z.string() });

/** How long the observe stream's address may take, its body included, before it fails as a `TimeoutError`. */
export const OBSERVE_REQUEST_TIMEOUT_MS = 10_000;

async function requestObserveUrl(url: string, signal: AbortSignal): Promise<string | null> {
    const response = await fetch(url, { cache: "no-store", signal });
    if (response.status === HTTP_NOT_FOUND) {
        return null;
    }
    if (!response.ok) {
        throw new Error(`The observe stream's address was refused with HTTP ${response.status}`);
    }
    return observeAddressSchema.parse(await response.json()).ws_url;
}

/** Ask the lobby for the socket of a game's observe stream; null where the id names no game. */
export function fetchObserveUrl(gameId: string, signal: AbortSignal): Promise<string | null> {
    const url = `/api/observe/${encodeURIComponent(gameId)}`;
    return requestWithDeadline(
        (bounded) => requestObserveUrl(url, bounded),
        signal,
        OBSERVE_REQUEST_TIMEOUT_MS,
    );
}

function abortError(): DOMException {
    return new DOMException("The replay load was cancelled", "AbortError");
}

/** Resolve after `delayMs` on the given timer, or reject with an `AbortError` once `signal` aborts, cancelling it. */
function wait(delayMs: number, retry: ReplayLoadRetry): Promise<void> {
    const { setTimer, signal } = retry;
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(abortError());
            return;
        }
        const cancel = setTimer(delayMs, settle);
        function settle(): void {
            signal.removeEventListener("abort", abort);
            resolve();
        }
        function abort(): void {
            cancel();
            reject(abortError());
        }
        signal.addEventListener("abort", abort, { once: true });
    });
}

export interface ReplayLoadRetry {
    readonly signal: AbortSignal;
    readonly setTimer: (delayMs: number, callback: () => void) => CancelTimer;
    /** Called once, as the first 404 starts the waiting. */
    readonly onWaiting: () => void;
}

interface ReplayLoad {
    readonly load: LoadReplay;
    readonly gameId: string;
    readonly retry: ReplayLoadRetry;
}

function isNotFound(fetched: ReplayFetch): boolean {
    return !fetched.ok && fetched.status === HTTP_NOT_FOUND;
}

async function reloadWhileNotFound(
    request: ReplayLoad,
    fetched: ReplayFetch,
    delays: readonly number[],
): Promise<ReplayFetch> {
    const [delayMs, ...later] = delays;
    if (delayMs === undefined || !isNotFound(fetched)) {
        return fetched;
    }
    await wait(delayMs, request.retry);
    const reloaded = await request.load(request.gameId, request.retry.signal);
    return reloadWhileNotFound(request, reloaded, later);
}

/**
 * Load a replay, asking again after each of `REPLAY_NOT_FOUND_RETRY_MS` while the server answers 404, and settling
 * with the last answer; any other answer settles at once. Aborting `signal` cancels a waiting retry and rejects with
 * an `AbortError`.
 */
export async function loadReplayUntilFound(
    load: LoadReplay,
    gameId: string,
    retry: ReplayLoadRetry,
): Promise<ReplayFetch> {
    const fetched = await load(gameId, retry.signal);
    if (!isNotFound(fetched)) {
        return fetched;
    }
    retry.onWaiting();
    return reloadWhileNotFound({ gameId, load, retry }, fetched, REPLAY_NOT_FOUND_RETRY_MS);
}
