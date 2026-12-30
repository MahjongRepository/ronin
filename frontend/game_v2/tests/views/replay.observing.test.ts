import { afterEach, assert, describe, expect, it, vi } from "vitest";

import { type ManualClock } from "#tests/fixtures/clock";
import { resetPageLanguage } from "#tests/fixtures/language";
import { encodeReplayRecords, joinBytes } from "#tests/fixtures/replay-records";
import {
    LINKS,
    type MountedReplay,
    button,
    element,
    loaderKept,
    mountReplay,
    mounts,
    pressKey,
    runTimers,
    textOf,
} from "#tests/fixtures/replay-view";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { OBSERVE_REOPEN_MS, OBSERVE_SILENCE_MS } from "@/entities/replay";
import { DISCARD_LANDING_MS, readReplayFile } from "@/entities/table";
import { FOUR_PLAYER, SANMA } from "@/shared/game-mode";
import { t } from "@/shared/i18n";
import {
    EVENT_TYPE,
    GAME_TYPE,
    type ObserveAnswer,
    REPLAY_VERSION,
    WIRE_KEY,
} from "@/shared/protocol";
import { type ObserveHandlers, type OpenObserve } from "@/shared/websocket";

interface FakeObserve {
    readonly openObserve: OpenObserve;
    /** Every stream opened, in order: the cursor it was opened from and whether the page closed it. */
    readonly streams: { readonly from: number; closed: boolean }[];
    /** Push a message on the newest stream. */
    readonly push: (answer: ObserveAnswer) => void;
    readonly lose: () => void;
}

function fakeObserve(): FakeObserve {
    const streams: FakeObserve["streams"] = [];
    let newest: ObserveHandlers | null = null;
    return {
        lose: () => newest?.onLost(false),
        openObserve: (_gameId, from, handlers) => {
            const stream = { closed: false, from };
            streams.push(stream);
            newest = handlers;
            return () => {
                stream.closed = true;
            };
        },
        push: (answer) => newest?.onAnswer(answer),
        streams,
    };
}

function observeAnswer(
    records: Uint8Array,
    next: number,
    options: Partial<ObserveAnswer> = {},
): ObserveAnswer {
    return {
        availableInMs: 0,
        delayMs: 300_000,
        ended: false,
        gameType: GAME_TYPE.HANCHAN,
        handByHand: false,
        mode: FOUR_PLAYER,
        next,
        players: ["Akagi", "Washizu", "Ten", "Hiro"],
        records,
        stickers: [],
        ...options,
    };
}

/** The pao game's bytes up to its first discard, then the records after it, one by one. */
function paoThroughDiscard(): { readonly opening: Uint8Array; readonly rest: Uint8Array[] } {
    const file = readReplayFile(engineReplayBytes("pao"));
    assert(file.ok);
    const lines = file.lines.map(({ raw }) => encodeReplayRecords([raw]));
    const discard = file.lines.findIndex(
        ({ raw }) => raw[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.DISCARD,
    );
    const version = encodeReplayRecords([{ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION }]);
    return {
        opening: joinBytes([version, ...lines.slice(0, discard)]),
        rest: lines.slice(discard),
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
    it("shows the stream live until it ends, opening a lost one again from its cursor", () => {
        const stream = fakeObserve();
        const watched = mountReplay("", { openObserve: stream.openObserve });
        stream.push(observeAnswer(engineReplayBytes("full_game"), 7, { delayMs: 0 }));
        expect(textOf(watched.host, ".board-center__live")).toBe("Live");
        expect(watched.host.querySelector<HTMLElement>(".board-center__live")?.dataset.tip).toBe(
            "Live game, shown as it is played.",
        );

        stream.lose();
        watched.clock.advanceTo(OBSERVE_REOPEN_MS);
        stream.push(observeAnswer(new Uint8Array(), 7, { delayMs: 0, ended: true }));
        runTimers(watched.clock);

        expect(stream.streams.map(({ from }) => from)).toEqual([0, 7]);
        expect(textOf(watched.host, ".board-center__live")).toBeUndefined();
    });

    it("offers no wall, neither from the dora nor in the tools", () => {
        const stream = fakeObserve();
        const { host } = mountReplay("", { openObserve: stream.openObserve });
        stream.push(observeAnswer(engineReplayBytes("full_game"), 7));

        button(host, ".replay-controls__option--tools").click();

        expect(host.querySelector(".replay-tools")).not.toBeNull();
        expect(host.querySelector(".replay-tools__wall, button.board-dora__tiles")).toBeNull();
    });

    it("keeps the page loader up, its line told to assistive tech, until the stream brings the game", () => {
        const stream = fakeObserve();
        const watched = mountReplay("", { openObserve: stream.openObserve });
        expect(textOf(watched.host, "[role=status]")).toBe("Loading the game…");
        expect(loaderKept(watched.host)).toBe(true);

        stream.push(observeAnswer(engineReplayBytes("full_game"), 7));
        expect(loaderKept(watched.host)).toBe(false);
    });

    it("counts down to a sanma game over a table with no empty fourth side", () => {
        const observe = fakeObserve();
        const { host } = mountReplay("", { openObserve: observe.openObserve });
        observe.push(
            observeAnswer(new Uint8Array(), 0, {
                availableInMs: 60_000,
                mode: SANMA,
                players: ["Akagi", "Washizu", "Ten"],
            }),
        );

        expect(
            [...host.querySelectorAll(".board-river")].map((river) =>
                river.getAttribute("data-area"),
            ),
        ).toEqual(["bottom-discards", "right-discards", "top-discards"]);
        expect(host.querySelectorAll(".board-zones__field")).toHaveLength(2);
    });

    it("says a ranked round is shown once it ends when its countdown is over and nothing came", () => {
        const observe = fakeObserve();
        const { host } = mountReplay("", { openObserve: observe.openObserve });
        observe.push(observeAnswer(new Uint8Array(), 0, { handByHand: true }));

        expect(textOf(host, ".seating__confirm")).toBe(t("replay.observe.after_round"));
    });

    it("asks before leaving the countdown, Escape going back to it and the game's start leaving the question open", () => {
        const observe = fakeObserve();
        const { host } = mountReplay("", { openObserve: observe.openObserve });
        observe.push(observeAnswer(new Uint8Array(), 0, { availableInMs: 60_000 }));

        button(host, ".leave-button").click();
        pressKey(element(host, ".leave-confirm"), "Escape");
        expect(host.querySelector(".leave-confirm")).toBeNull();

        button(host, ".leave-button").click();
        observe.push(observeAnswer(new Uint8Array(), 0, { availableInMs: 30_000 }));
        observe.push(observeAnswer(engineReplayBytes("full_game"), 7));
        expect(host.querySelector(".board-center__live")).not.toBeNull();
        expect(element(host, ".leave-confirm__leave").getAttribute("href")).toBe(LINKS.lobby);
    });

    it("lets a discard's clack land on time when the next draw follows before its tile lands", () => {
        const stream = fakeObserve();
        const watched = mountReplay("", { openObserve: stream.openObserve, soundOn: true });
        const { opening, rest } = paoThroughDiscard();
        const [discard, draw] = rest;
        stream.push(observeAnswer(opening, 4));
        advanceThrough(watched.clock, 1000);
        stream.push(observeAnswer(discard, 5));
        advanceThrough(watched.clock, 1000 + DISCARD_LANDING_MS - 1);
        stream.push(observeAnswer(draw, 6));
        const beforeLanding = discardClacks(watched);
        advanceThrough(watched.clock, 1000 + DISCARD_LANDING_MS);

        expect([beforeLanding, discardClacks(watched)]).toEqual([0, 1]);
    });

    it("closes the stream once a damaged message leaves nothing to show", () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const stream = fakeObserve();
        const watched = mountReplay("", { openObserve: stream.openObserve });
        stream.push(observeAnswer(new Uint8Array([193]), 1));
        watched.clock.advanceTo(10 * OBSERVE_SILENCE_MS);

        expect(textOf(watched.host, ".replay-state__title")).toBeDefined();
        expect(stream.streams).toEqual([{ closed: true, from: 0 }]);
    });

    it("closes the stream on dispose and opens none afterwards", () => {
        const stream = fakeObserve();
        const disposed = mountReplay("", { openObserve: stream.openObserve });
        stream.push(observeAnswer(engineReplayBytes("full_game"), 7));
        disposed.dispose();
        disposed.clock.advanceTo(10 * OBSERVE_SILENCE_MS);

        expect(stream.streams).toEqual([{ closed: true, from: 0 }]);
    });
});
