import { afterEach, describe, expect, test, vi } from "vitest";

import {
    HANDOFF_REQUEST_TIMEOUT_MS,
    OBSERVE_REQUEST_TIMEOUT_MS,
    REPLAY_REQUEST_TIMEOUT_MS,
    fetchGameHandoff,
    fetchObserve,
    fetchReplay,
} from "@/shared/api";

/** A fetch whose headers arrive at once and whose body ends only as its request's signal aborts, with its reason. */
function bodyUntilAborted(_url: string, init?: RequestInit): Promise<Response> {
    const { signal } = init ?? {};
    const body = new ReadableStream({
        start(controller): void {
            signal?.addEventListener("abort", () => controller.error(signal.reason), {
                once: true,
            });
        },
    });
    return Promise.resolve(new Response(body));
}

const DEADLINED_REQUESTS = [
    {
        name: "fetchGameHandoff",
        request: (signal: AbortSignal): Promise<unknown> => fetchGameHandoff(signal),
        timeoutMs: HANDOFF_REQUEST_TIMEOUT_MS,
    },
    {
        name: "fetchObserve",
        request: (signal: AbortSignal): Promise<unknown> => fetchObserve("g", 3, signal),
        timeoutMs: OBSERVE_REQUEST_TIMEOUT_MS,
    },
    {
        name: "fetchReplay",
        request: (signal: AbortSignal): Promise<unknown> => fetchReplay("g", signal),
        timeoutMs: REPLAY_REQUEST_TIMEOUT_MS,
    },
] as const;

/** The error a request whose body never ends rejects with, once `end` ran on its caller's controller. */
async function unfinishedRequestError(
    request: (signal: AbortSignal) => Promise<unknown>,
    end: (caller: AbortController) => Promise<void>,
): Promise<unknown> {
    vi.stubGlobal("fetch", vi.fn(bodyUntilAborted));
    const caller = new AbortController();
    const settled = request(caller.signal).then(
        () => null,
        (error: unknown) => error,
    );
    await end(caller);
    return settled;
}

describe.each(DEADLINED_REQUESTS)("$name", ({ request, timeoutMs }) => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    test("fails a body still unanswered past its time limit as a timeout, and one its caller aborts as aborted", async () => {
        vi.useFakeTimers();

        const timedOut = await unfinishedRequestError(request, async () => {
            await vi.advanceTimersByTimeAsync(timeoutMs);
        });
        const aborted = await unfinishedRequestError(request, async (caller) => {
            await vi.advanceTimersByTimeAsync(timeoutMs - 1);
            caller.abort();
        });

        expect([timedOut, aborted]).toEqual([
            expect.objectContaining({ name: "TimeoutError" }),
            expect.objectContaining({ name: "AbortError" }),
        ]);
        expect(vi.getTimerCount()).toBe(0);
    });
});
