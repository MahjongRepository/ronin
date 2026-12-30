import { afterEach, describe, expect, test, vi } from "vitest";

import { ManualClock } from "#tests/fixtures/clock";
import {
    type LoadReplay,
    type ReplayFetch,
    type ReplayLoadRetry,
    fetchReplay,
    isAbortError,
    loadReplayUntilFound,
} from "@/shared/api";
import { REPLAY_VERSION } from "@/shared/protocol";

describe("fetchReplay", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    test("asks for the replay at the URL of the replay version the client reads", async () => {
        const fetched = vi.fn(() => Promise.resolve(new Response(new Uint8Array([7]))));
        vi.stubGlobal("fetch", fetched);
        const { signal } = new AbortController();

        await expect(fetchReplay("g 1", signal)).resolves.toEqual({
            content: new Uint8Array([7]),
            ok: true,
        });
        expect(fetched).toHaveBeenCalledWith(
            `/api/replays/g%201?v=${encodeURIComponent(REPLAY_VERSION)}&revision=1`,
            expect.anything(),
        );
    });
});

interface ScriptedLoad {
    readonly load: LoadReplay;
    readonly calls: () => number;
}

/** A loader answering each call with the next of `answers`, the last repeated. */
function scriptedLoad(answers: readonly ReplayFetch[]): ScriptedLoad {
    let calls = 0;
    return {
        calls: () => calls,
        load: () => {
            const answer = answers[Math.min(calls, answers.length - 1)];
            calls += 1;
            return Promise.resolve(answer);
        },
    };
}

const NOT_FOUND: ReplayFetch = { ok: false, status: 404 };
const FOUND: ReplayFetch = { content: new Uint8Array([1, 2, 3]), ok: true };

async function settle(turns = 5): Promise<void> {
    for (let turn = 0; turn < turns; turn += 1) {
        await Promise.resolve();
    }
}

/** Move the clock to `at` and let the load go on. */
async function advanceTo(clock: ManualClock, at: number): Promise<void> {
    clock.advanceTo(at);
    await settle();
}

function retryOn(clock: ManualClock, onWaiting = (): void => {}): ReplayLoadRetry {
    return { onWaiting, setTimer: clock.setTimer, signal: new AbortController().signal };
}

describe("loadReplayUntilFound", () => {
    test("asks again after 500, 1000 and 2000 ms while the replay is not found, then settles on it", async () => {
        const clock = new ManualClock();
        const scripted = scriptedLoad([NOT_FOUND, NOT_FOUND, NOT_FOUND, FOUND]);
        let waiting = 0;
        const loading = loadReplayUntilFound(
            scripted.load,
            "g1",
            retryOn(clock, () => {
                waiting += 1;
            }),
        );

        await advanceTo(clock, 0);
        expect(scripted.calls()).toBe(1);
        await advanceTo(clock, 499);
        expect(scripted.calls()).toBe(1);
        await advanceTo(clock, 500);
        expect(scripted.calls()).toBe(2);
        await advanceTo(clock, 1499);
        expect(scripted.calls()).toBe(2);
        await advanceTo(clock, 1500);
        expect(scripted.calls()).toBe(3);
        await advanceTo(clock, 3499);
        expect(scripted.calls()).toBe(3);
        await advanceTo(clock, 3500);
        expect(scripted.calls()).toBe(4);

        expect(await loading).toEqual(FOUND);
        expect(waiting).toBe(1);
    });

    test("settles on 404 once its retries are spent, and at once on any other answer", async () => {
        const clock = new ManualClock();
        const missing = loadReplayUntilFound(scriptedLoad([NOT_FOUND]).load, "g1", retryOn(clock));
        await advanceTo(clock, 0);
        await advanceTo(clock, 500);
        await advanceTo(clock, 1500);
        await advanceTo(clock, 3500);
        const refused = scriptedLoad([{ ok: false, status: 500 }]);

        expect(await missing).toEqual(NOT_FOUND);
        expect(await loadReplayUntilFound(refused.load, "g1", retryOn(clock))).toEqual({
            ok: false,
            status: 500,
        });
    });

    test("cancels a waiting retry when aborted, asking nothing more", async () => {
        const clock = new ManualClock();
        const abort = new AbortController();
        const scripted = scriptedLoad([NOT_FOUND]);
        const loading = loadReplayUntilFound(scripted.load, "g1", {
            onWaiting: () => {},
            setTimer: clock.setTimer,
            signal: abort.signal,
        });
        await settle();

        abort.abort();
        clock.advanceTo(10_000);

        await expect(loading).rejects.toSatisfy(isAbortError);
        expect(scripted.calls()).toBe(1);
        expect(clock.lastTimer().cancelled).toBe(true);
    });
});
