import { afterEach, assert, describe, expect, it, vi } from "vitest";

import { type ManualClock } from "#tests/fixtures/clock";
import { resetPageLanguage } from "#tests/fixtures/language";
import {
    type MountedReplay,
    loaderKept,
    mountReplay,
    mounts,
    runTimers,
    settle,
    textOf,
} from "#tests/fixtures/replay-view";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { OBSERVE_PACE_BUFFER_MS, OBSERVE_POLL_MS } from "@/entities/replay";
import { DISCARD_LANDING_MS, readReplayFile } from "@/entities/table";
import { type ObserveFetch } from "@/shared/api";
import { GAME_TYPE } from "@/shared/protocol";
import { type FetchObserve } from "@/views/replay";

interface FakeObserve {
    readonly fetchObserve: FetchObserve;
    /** Every request asked, in order: the cursor it asked from and its signal. */
    readonly requests: { readonly from: number; readonly signal: AbortSignal }[];
    readonly answer: (fetched: ObserveFetch) => Promise<void>;
}

/** An observe stream whose every request waits until the test answers it. */
function fakeObserve(): FakeObserve {
    const requests: FakeObserve["requests"] = [];
    const pending: ((fetched: ObserveFetch) => void)[] = [];
    return {
        async answer(fetched) {
            await settle();
            pending.shift()?.(fetched);
            await settle();
        },
        fetchObserve: (_gameId, from, signal) => {
            requests.push({ from, signal });
            return new Promise((resolve) => {
                pending.push(resolve);
            });
        },
        requests,
    };
}

/** The stamps of an answer carrying `records`, each by its index. */
function stampsOf(records: Uint8Array, stamp: (index: number) => number): number[] {
    if (records.length === 0) {
        return [];
    }
    const file = readReplayFile(records);
    assert(file.ok);
    return file.lines.map((_line, index) => stamp(index));
}

/** When the pao game's discard and the draw after it, its records 5 and 6, were collected; the records before at 0. */
const PAO_DRAW_STAMP = 1000;

function paoStampThroughDraw(index: number): number {
    if (index < 5) {
        return 0;
    }
    return index < 7 ? PAO_DRAW_STAMP : 60 * PAO_DRAW_STAMP;
}

interface ObserveAnswerOptions {
    readonly ended?: boolean;
    readonly availableInMs?: number;
    readonly cutoffMs?: number;
    readonly delayMs?: number;
    readonly stamp?: (index: number) => number;
}

/**
 * An observe answer carrying `records`, the cursor after them `next`: by default the stream going on, the delay passed
 * and every record collected as the delay's cutoff came.
 */
function observeAnswer(
    records: Uint8Array,
    next: number,
    {
        ended = false,
        availableInMs = 0,
        cutoffMs = 0,
        delayMs = 300_000,
        stamp = () => 0,
    }: ObserveAnswerOptions = {},
): ObserveFetch {
    return {
        answer: {
            availableInMs,
            cutoffMs,
            delayMs,
            ended,
            gameType: GAME_TYPE.HANCHAN,
            next,
            players: ["Akagi", "Washizu", "Ten", "Hiro"],
            records,
            stamps: stampsOf(records, stamp),
            startedAt: 0,
            stickers: [],
        },
        ok: true,
    };
}

/** Fire each live timer due by `at` at its own time, the ones they arm included, then move the clock to `at`. */
function advanceThrough(clock: ManualClock, at: number): void {
    for (;;) {
        const due = clock.timers.filter((timer) => !timer.cancelled && timer.at <= at);
        if (due.length === 0) {
            break;
        }
        clock.advanceTo(Math.min(...due.map((timer) => timer.at)));
    }
    clock.advanceTo(at);
}

function discardClacks(mounted: MountedReplay): number {
    return mounted.sound.played.filter((cue) => cue === "discard").length;
}

afterEach(() => {
    vi.restoreAllMocks();
    resetPageLanguage();
    for (const mounted of mounts.splice(0)) {
        mounted.dispose();
    }
    document.body.innerHTML = "";
});

describe("mountReplayView - observing", () => {
    it("asks the stream again from the cursor each answer returns, live until it ends, and nothing once it ended", async () => {
        const stream = fakeObserve();
        const watched = mountReplay("", { fetchObserve: stream.fetchObserve });
        await stream.answer(observeAnswer(engineReplayBytes("full_game"), 7, { delayMs: 0 }));
        expect(textOf(watched.host, ".board-center__live")).toBe("Live");
        expect(watched.host.querySelector<HTMLElement>(".board-center__live")?.dataset.tip).toBe(
            "Live game, shown as it is played.",
        );

        watched.clock.advanceTo(OBSERVE_POLL_MS);
        await stream.answer(observeAnswer(new Uint8Array(), 7, { delayMs: 0, ended: true }));
        runTimers(watched.clock);
        await settle();

        expect(stream.requests.map(({ from }) => from)).toEqual([0, 7]);
        expect(textOf(watched.host, ".board-center__live")).toBeUndefined();
    });

    it("keeps the page loader up, its line told to assistive tech, until the stream brings the game", async () => {
        const stream = fakeObserve();
        const watched = mountReplay("", { fetchObserve: stream.fetchObserve });
        expect(textOf(watched.host, "[role=status]")).toBe("Loading the game…");
        expect(loaderKept(watched.host)).toBe(true);

        await stream.answer(observeAnswer(engineReplayBytes("full_game"), 7));
        expect(loaderKept(watched.host)).toBe(false);
    });

    it("lets a discard's clack land on time when the next stop follows before its tile lands", async () => {
        const stream = fakeObserve();
        const watched = mountReplay("", { fetchObserve: stream.fetchObserve, soundOn: true });
        await stream.answer(
            observeAnswer(new Uint8Array(), 0, { availableInMs: 1000, cutoffMs: -1000 }),
        );
        watched.clock.advanceTo(OBSERVE_POLL_MS);
        await stream.answer(
            observeAnswer(engineReplayBytes("pao"), 0, { stamp: paoStampThroughDraw }),
        );
        const drawDue = 1000 + OBSERVE_PACE_BUFFER_MS + PAO_DRAW_STAMP;
        advanceThrough(watched.clock, drawDue);
        const atDraw = discardClacks(watched);
        advanceThrough(watched.clock, drawDue + DISCARD_LANDING_MS);

        expect(discardClacks(watched) - atDraw).toBe(1);
    });

    it("aborts the request in flight on dispose and asks nothing afterwards", async () => {
        const disposedStream = fakeObserve();
        const disposed = mountReplay("", { fetchObserve: disposedStream.fetchObserve });
        await disposedStream.answer(observeAnswer(engineReplayBytes("full_game"), 7));
        disposed.clock.advanceTo(OBSERVE_POLL_MS);
        disposed.dispose();
        disposed.clock.advanceTo(10 * OBSERVE_POLL_MS);
        await settle();

        expect(disposedStream.requests.map(({ from, signal }) => [from, signal.aborted])).toEqual([
            [0, true],
            [7, true],
        ]);
    });
});
