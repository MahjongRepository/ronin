import { assert, describe, expect, it } from "vitest";

import { LOADING, loaded, script, step, where } from "#tests/fixtures/replay-page";
import { encodeReplayRecords, joinBytes } from "#tests/fixtures/replay-records";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { DEFAULT_INPUT_SETTING } from "@/entities/client";
import {
    DEFAULT_REPLAY_PREFS,
    type LoadedReplayScreen,
    OBSERVE_PACE_BUFFER_MS,
    OBSERVE_POLL_MS,
    OBSERVE_RESULT_HOLD_MS,
    type ObserveOpening,
    type ReplayPageEffect,
    type ReplayPageInput,
    type ReplayScreen,
    canStep,
    replayPageDeadline,
    type stepReplayPage,
} from "@/entities/replay";
import { HELD_PANEL_DELAY_MS, STICKER_MS, readReplayFile } from "@/entities/table";
import { type ObserveFetch } from "@/shared/api";
import {
    EVENT_TYPE,
    GAME_TYPE,
    type ObserveAnswer,
    REPLAY_VERSION,
    WIRE_KEY,
} from "@/shared/protocol";

const OBSERVE_OPENING: ObserveOpening = {
    animationsOn: true,
    input: DEFAULT_INPUT_SETTING,
    keepAutoWin: false,
    prefs: DEFAULT_REPLAY_PREFS,
    roundListOpen: false,
    soundOn: false,
    stickersOn: true,
};

const PLAYERS = ["Akagi", "Washizu", "Ten", "Hiro"];

/** An engine replay as its observe stream sends it: each event record, its game start without the seed. */
function observeRecords(name: string): readonly Uint8Array[] {
    const file = readReplayFile(engineReplayBytes(name));
    assert(file.ok);
    return file.lines.map(({ raw }) =>
        encodeReplayRecords([
            Object.fromEntries(
                Object.entries(raw).filter(([key]) => Number(key) !== WIRE_KEY.SEED),
            ),
        ]),
    );
}

const VERSION_RECORD = encodeReplayRecords([{ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION }]);

/** The index of the first record of `type` at or after `from`. */
function recordIndex(name: string, type: number, from = 0): number {
    const file = readReplayFile(engineReplayBytes(name));
    assert(file.ok);
    const found = file.lines.findIndex(
        ({ raw }, index) => index >= from && raw[WIRE_KEY.EVENT_TYPE] === type,
    );
    assert(found !== -1);
    return found;
}

/** How far apart the table collected the stream's records, unless a test stamps them otherwise. */
const RECORD_MS = 1000;

function evenStamp(index: number): number {
    return index * RECORD_MS;
}

interface AnswerOptions {
    readonly availableInMs?: number;
    readonly ended?: boolean;
    readonly stamp?: (index: number) => number;
    readonly cutoffMs?: number;
    readonly stickers?: ObserveAnswer["stickers"];
    readonly stampedRecords?: number;
}

/**
 * An observe answer carrying records `from` up to `to` of the stream, the version record first when from 0, each
 * stamped by its index in the stream (only the first `stampedRecords` where given), its cutoff unless given the newest
 * carried record's stamp, or with none the wait left before the start.
 */
function answer(
    records: readonly Uint8Array[],
    [from, to]: readonly [number, number],
    {
        availableInMs = 0,
        ended = false,
        stamp = evenStamp,
        cutoffMs,
        stickers = [],
        stampedRecords,
    }: AnswerOptions = {},
): ReplayPageInput {
    const carried = records.slice(from, to);
    const stamped = carried.slice(0, stampedRecords);
    const bytes = joinBytes(
        from === 0 && carried.length > 0 ? [VERSION_RECORD, ...carried] : carried,
    );
    const fetched: ObserveFetch = {
        answer: {
            availableInMs,
            cutoffMs: cutoffMs ?? (carried.length === 0 ? -availableInMs : stamp(to - 1)),
            delayMs: 300_000,
            ended,
            gameType: GAME_TYPE.HANCHAN,
            next: from + carried.length,
            players: PLAYERS,
            records: bytes,
            stamps: stamped.map((_record, index) => stamp(from + index)),
            startedAt: 0,
            stickers,
        },
        ok: true,
    };
    return { fetched, kind: "observe_fetched", opening: OBSERVE_OPENING };
}

/** Tick at each deadline the screen holds until it holds none, every effect asked on the way. */
function tickAll(screen: ReplayScreen): {
    readonly screen: ReplayScreen;
    readonly effects: readonly ReplayPageEffect[];
} {
    let shown = screen;
    const effects: ReplayPageEffect[] = [];
    for (let due = replayPageDeadline(shown); due !== null; due = replayPageDeadline(shown)) {
        const ticked = step(shown, { kind: "tick" }, due);
        shown = ticked.screen;
        effects.push(...ticked.effects);
    }
    return { effects, screen: shown };
}

function observeOf(screen: ReplayScreen): NonNullable<LoadedReplayScreen["observe"]> {
    const { observe } = loaded(screen);
    assert(observe !== null);
    return observe;
}

/** What a waiting observe screen shows of its countdown, the effects that reached it and its next deadline. */
function countdownShown(stepped: ReturnType<typeof stepReplayPage>): Record<string, unknown> {
    assert(stepped.screen.kind === "observe_waiting");
    return {
        deadline: replayPageDeadline(stepped.screen),
        effects: stepped.effects,
        players: stepped.screen.countdown?.players,
        remainingMs: stepped.screen.countdown?.remainingMs,
    };
}

/** A viewer who arrived before the delay passed: the countdown, its redraw and poll, then the first records. */
function countdownScenario(): Record<
    "asked" | "counting" | "hidden" | "redrawn" | "started",
    ReturnType<typeof stepReplayPage>
> & { readonly shown: ReplayScreen } {
    const records = observeRecords("pao");
    const started = step(LOADING, { kind: "observe_started" }, 0);
    const counting = step(started.screen, answer(records, [0, 0], { availableInMs: 2500 }), 100);
    const redrawn = step(counting.screen, { kind: "tick" }, 600);
    const asked = step(redrawn.screen, { kind: "tick" }, 100 + OBSERVE_POLL_MS);
    const firstDiscard = recordIndex("pao", EVENT_TYPE.DISCARD);
    const { screen: shown } = step(asked.screen, answer(records, [0, firstDiscard + 1]), 2200);
    return {
        asked,
        counting,
        hidden: step(shown, { kind: "page_hide" }, 2300),
        redrawn,
        shown,
        started,
    };
}

/**
 * A late viewer opened at 0 on the first round up to its result, viewing from another seat and waiting at the newest
 * stop, asking on at its poll, then the records through the result to the next round's first discard.
 */
function extendedScenario(): {
    readonly records: readonly Uint8Array[];
    readonly roundEnd: number;
    readonly lastDiscard: number;
    readonly first: ReplayScreen;
    readonly viewed: ReplayScreen;
    readonly waiting: ReturnType<typeof stepReplayPage>;
    readonly extended: ReplayScreen;
} {
    const records = observeRecords("full_game");
    const roundEnd = recordIndex("full_game", EVENT_TYPE.ROUND_END);
    const lastDiscard = recordIndex("full_game", EVENT_TYPE.DISCARD, roundEnd);
    const { screen: first } = step(
        step(LOADING, { kind: "observe_started" }).screen,
        answer(records, [0, roundEnd]),
    );
    const { screen: viewed } = step(first, { kind: "view_position", position: "right" }, 10);
    const waiting = step(viewed, { kind: "tick" }, replayPageDeadline(viewed) ?? 0);
    const extended = step(
        waiting.screen,
        answer(records, [roundEnd, lastDiscard + 1]),
        OBSERVE_POLL_MS + 100,
    );
    return { extended: extended.screen, first, lastDiscard, records, roundEnd, viewed, waiting };
}

/** When the extended replay's result is due: its record one step after the first answer's cutoff, then the buffer. */
const RESULT_DUE = RECORD_MS + OBSERVE_PACE_BUFFER_MS;

/** How long autoplay holds a result's first page: its panel's delay, then the hold. */
const RESULT_SHOWN = HELD_PANEL_DELAY_MS + OBSERVE_RESULT_HOLD_MS;

/** The extended replay played on: the result, the next deal, the newest stop, then the stream's end played out. */
function playedOnScenario({
    extended,
    lastDiscard,
    records,
}: ReturnType<typeof extendedScenario>): Record<"atResult" | "crossed" | "newest", ReplayScreen> & {
    readonly ended: ReturnType<typeof tickAll>;
} {
    const { screen: atResult } = step(extended, { kind: "tick" }, RESULT_DUE);
    const { screen: crossed } = step(atResult, { kind: "tick" }, RESULT_DUE + RESULT_SHOWN);
    const { screen: newest } = tickAll(crossed);
    const rest = answer(records, [lastDiscard + 1, records.length], { ended: true });
    const ended = tickAll(step(newest, rest, 9000).screen);
    return { atResult, crossed, ended, newest };
}

/** A viewer who saw the countdown, then got the whole game in one answer that ends the stream, played out. */
function endedScenario(): {
    readonly whole: ReplayScreen;
    readonly played: ReturnType<typeof tickAll>;
} {
    const records = observeRecords("pao");
    const counting = step(
        step(LOADING, { kind: "observe_started" }).screen,
        answer(records, [0, 0], { availableInMs: 1000 }),
    ).screen;
    const { screen: whole } = step(
        counting,
        answer(records, [0, records.length], { ended: true }),
        1000,
    );
    return { played: tickAll(whole), whole };
}

/** A late viewer waiting at the newest stop before the round's result, whose next request is answered 404. */
function goneScenario(): {
    readonly roundEnd: number;
    readonly waiting: ReturnType<typeof tickAll>;
    readonly gone: ReplayScreen;
} {
    const records = observeRecords("pao");
    const roundEnd = recordIndex("pao", EVENT_TYPE.ROUND_END);
    const waiting = tickAll(
        step(step(LOADING, { kind: "observe_started" }).screen, answer(records, [0, roundEnd]))
            .screen,
    );
    const notFound: ReplayPageInput = {
        fetched: { ok: false, status: 404 },
        kind: "observe_fetched",
        opening: OBSERVE_OPENING,
    };
    return { gone: step(waiting.screen, notFound, 3000).screen, roundEnd, waiting };
}

function pairedStamp(index: number): number {
    return Math.floor(index / 2) * RECORD_MS;
}

/**
 * A viewer whose countdown at 0 had 1000 left, opened by a slow answer at 1800 on records stamped two to a step, a
 * later answer extending them, then ticks on either side of the first stop's due time and twice at the next, which two
 * stops share.
 */
function pacedScenario(): { readonly firstDue: number; readonly screens: readonly ReplayScreen[] } {
    const records = observeRecords("pao");
    const counting = step(
        step(LOADING, { kind: "observe_started" }).screen,
        answer(records, [0, 0], { availableInMs: 1000 }),
    ).screen;
    const shown = step(counting, answer(records, [0, 4], { stamp: pairedStamp }), 1800).screen;
    const asked = step(shown, { kind: "tick" }, 1800 + OBSERVE_POLL_MS).screen;
    const grown = step(asked, answer(records, [4, 10], { stamp: pairedStamp }), 3900).screen;
    const firstDue = 1000 + OBSERVE_PACE_BUFFER_MS + pairedStamp(3);
    const tick: ReplayPageInput = { kind: "tick" };
    const { screens } = script(grown, [
        [tick, firstDue - 1],
        [tick, firstDue],
        [tick, firstDue + RECORD_MS - 1],
        [tick, firstDue + RECORD_MS],
        [tick, firstDue + RECORD_MS],
    ]);
    return { firstDue, screens: [shown, grown, ...screens] };
}

/**
 * A late viewer opened at 0 on the first round up to its result, its pace fixed by that answer's cutoff, played to the
 * newest stop, with the stream's next request in flight.
 */
function waitingAtNewest(stickers: ObserveAnswer["stickers"] = []): {
    readonly records: readonly Uint8Array[];
    readonly roundEnd: number;
    readonly cutoffMs: number;
    readonly first: ReplayScreen;
    readonly waiting: ReplayScreen;
} {
    const records = observeRecords("pao");
    const roundEnd = recordIndex("pao", EVENT_TYPE.ROUND_END);
    const { screen: first } = step(
        step(LOADING, { kind: "observe_started" }).screen,
        answer(records, [0, roundEnd], { stickers }),
    );
    const { screen: waiting } = tickAll(first);
    return { cutoffMs: evenStamp(roundEnd - 1), first, records, roundEnd, waiting };
}

function polls(effects: readonly ReplayPageEffect[]): readonly ReplayPageEffect[] {
    return effects.filter((effect) => effect.kind === "fetch_observe");
}

describe("stepReplayPage - observe", () => {
    it("counts down over the players with no records, asks again once due, and opens the first records at the first deal, playing on as the page hides", () => {
        const { asked, counting, hidden, redrawn, shown, started } = countdownScenario();

        expect(started.effects).toEqual([{ from: 0, kind: "fetch_observe" }]);
        expect(countdownShown(counting)).toEqual({
            deadline: 600,
            effects: [],
            players: PLAYERS,
            remainingMs: 2500,
        });
        expect(countdownShown(redrawn)).toMatchObject({ deadline: 1600, remainingMs: 2000 });
        expect(countdownShown(asked)).toMatchObject({
            deadline: 2600,
            effects: [{ from: 0, kind: "fetch_observe" }],
            remainingMs: 500,
        });
        const { autoplay, observe, replay, seating, view } = loaded(shown);
        expect(view.cursor).toEqual(replay.opening);
        expect(view.bottomSeat).toBe(replay.firstDealerSeat);
        expect(autoplay.playing).toBe(true);
        expect(seating).toBe(false);
        expect(observe?.pollAt).toBe(2200 + OBSERVE_POLL_MS);
        expect(loaded(hidden.screen).autoplay).toEqual(autoplay);
    });

    it("plays each stop once the table's pace has it due and not before, keeping the countdown answer's anchor past a slow first record, and stops sharing a stamp back to back", () => {
        const { firstDue, screens } = pacedScenario();

        expect(
            screens.map((screen) => [
                loaded(screen).view.cursor.stop,
                loaded(screen).autoplay.dueAt,
            ]),
        ).toEqual([
            [0, firstDue],
            [0, firstDue],
            [0, firstDue],
            [1, firstDue + RECORD_MS],
            [1, firstDue + RECORD_MS],
            [2, firstDue + RECORD_MS],
            [3, firstDue + 2 * RECORD_MS],
        ]);
    });

    it("ignores every move of the cursor and autoplay's switch, the next seat's view still turning", () => {
        const { shown } = countdownScenario();
        const moves: readonly ReplayPageInput[] = [
            { command: "next", kind: "key", repeat: false },
            { command: "play", kind: "key", repeat: false },
            { deltaPx: 400, kind: "wheel" },
            { direction: "next", kind: "step_press", primary: true },
            { cursor: { page: 0, stop: 1 }, kind: "select_round" },
            { kind: "toggle_play" },
        ];
        const viewed = step(shown, { command: "view", kind: "key", repeat: false }, 2300);

        expect(moves.filter((input) => step(shown, input, 2300).screen !== shown)).toEqual([]);
        expect(canStep(shown, "next")).toBe(false);
        expect(loaded(viewed.screen).view.bottomSeat).toBe((loaded(shown).view.bottomSeat + 1) % 4);
    });

    it("extends the replay in place, autoplay crossing a round's result and the next deal, waiting at the newest stop until the stream ends", () => {
        const extension = extendedScenario();
        const { atResult, crossed, ended, newest } = playedOnScenario(extension);
        const { extended, first, roundEnd, viewed, waiting } = extension;

        const waitingAutoplay = { dueAt: null, heldUntil: null, playing: true };

        expect(loaded(first).view.cursor).toEqual(lastCursor(first));
        expect(polls(waiting.effects)).toEqual([{ from: roundEnd, kind: "fetch_observe" }]);
        expect(loaded(waiting.screen).autoplay).toEqual(waitingAutoplay);
        expect(loaded(extended).view).toEqual(loaded(viewed).view);
        expect(loaded(extended).autoplay.dueAt).toBe(RESULT_DUE);
        expect(loaded(atResult).view.cursor.stop).toBe(
            loaded(atResult).replay.navigation.rounds[0].resultStop,
        );
        expect(loaded(atResult).autoplay.dueAt).toBe(RESULT_DUE + RESULT_SHOWN);
        expect(where(crossed)).toEqual({ page: 0, round: 1, step: 0 });
        expect(where(newest).round).toBe(1);
        expect(loaded(newest).autoplay).toEqual(waitingAutoplay);
        const { autoplay, replay, view } = loaded(ended.screen);
        expect(view.cursor).toEqual(lastCursor(ended.screen));
        expect(replay.navigation.complete).toBe(true);
        expect(autoplay.playing).toBe(false);
        expect(polls(ended.effects)).toEqual([]);
    });

    it("shows a sticker-only answer's sticker from its due time for its time, the cursor kept, with no answer between", () => {
        const { cutoffMs, records, roundEnd, waiting } = waitingAtNewest();
        const sent = { character: 2, seat: 2, stampMs: cutoffMs + 1500, sticker: 3 } as const;
        const dueAt = 1500 + OBSERVE_PACE_BUFFER_MS;
        const received = step(
            waiting,
            answer(records, [roundEnd, roundEnd], { cutoffMs: sent.stampMs, stickers: [sent] }),
            3000,
        );
        const tick: ReplayPageInput = { kind: "tick" };
        const { screens } = script(received.screen, [
            [tick, dueAt - 1],
            [tick, dueAt],
            [tick, dueAt + STICKER_MS - 1],
            [tick, dueAt + STICKER_MS],
        ]);
        const shown = { at: dueAt, character: 2, lateMs: 0, seat: 2, sticker: 3 };

        expect(replayPageDeadline(received.screen)).toBe(dueAt);
        expect(
            [received.screen, ...screens].map((screen) => observeOf(screen).shownStickers),
        ).toEqual([[], [], [shown], [shown], []]);
        expect([received.screen, ...screens].map((screen) => loaded(screen).view.cursor)).toEqual(
            Array.from({ length: 5 }, () => loaded(waiting).view.cursor),
        );
    });

    it("never shows a sticker a first answer brings past its time, and shows one already due as late as it is", () => {
        const roundEnd = recordIndex("pao", EVENT_TYPE.ROUND_END);
        const cutoffMs = evenStamp(roundEnd - 1);
        const expired = cutoffMs - OBSERVE_PACE_BUFFER_MS - STICKER_MS;
        assert(expired >= 0);
        const { first } = waitingAtNewest([
            { character: 1, seat: 1, stampMs: expired, sticker: 1 },
            { character: 2, seat: 2, stampMs: cutoffMs - OBSERVE_PACE_BUFFER_MS - 500, sticker: 5 },
        ]);

        expect(observeOf(first).pendingStickers).toEqual([]);
        expect(observeOf(first).shownStickers).toEqual([
            { at: -500, character: 2, lateMs: 500, seat: 2, sticker: 5 },
        ]);
    });

    it("stops asking once the stream has ended and plays on from what it holds, and keeps the board on a late 404", () => {
        const { played, whole } = endedScenario();
        const { gone, roundEnd, waiting } = goneScenario();

        expect(observeOf(whole).pollAt).toBeNull();
        expect(loaded(whole).view.cursor).toEqual(loaded(whole).replay.opening);
        expect(polls(played.effects)).toEqual([]);
        expect(loaded(played.screen).autoplay.playing).toBe(false);
        expect(loaded(played.screen).view.cursor).toEqual(lastCursor(played.screen));
        expect(polls(waiting.effects)).toEqual([{ from: roundEnd, kind: "fetch_observe" }]);
        expect(loaded(gone).replay).toEqual(loaded(waiting.screen).replay);
        expect(loaded(gone).view).toEqual(loaded(waiting.screen).view);
        expect(observeOf(gone).gone).toBe(true);
        expect(loaded(gone).autoplay.playing).toBe(false);
        expect(replayPageDeadline(gone)).toBeNull();
    });

    it("cuts the stream before an answer stamping fewer records than it carries, the board kept, saying where, its autoplay stopped with nothing due", () => {
        const { records, roundEnd, waiting } = waitingAtNewest();
        const short = step(
            waiting,
            answer(records, [roundEnd, records.length], { stampedRecords: 1 }),
            3000,
        );
        const { autoplay, replay } = loaded(short.screen);

        expect(replay.navigation).toEqual(loaded(waiting).replay.navigation);
        expect(replay.damage?.lineNumber).toBe(roundEnd + 2);
        expect(observeOf(short.screen).ended).toBe(true);
        expect(autoplay.playing).toBe(false);
        expect(replayPageDeadline(short.screen)).toBeNull();
        expect(polls(short.effects)).toEqual([]);
    });
});

function lastCursor(screen: ReplayScreen): { readonly stop: number; readonly page: number } {
    const { stops } = loaded(screen).replay.navigation;
    const stop = stops.length - 1;
    return { page: stops[stop].pages - 1, stop };
}
