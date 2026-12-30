import { assert, describe, expect, it } from "vitest";

import { LOADING, loaded, script, step, where } from "#tests/fixtures/replay-page";
import { encodeReplayRecords, joinBytes } from "#tests/fixtures/replay-records";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { DEFAULT_INPUT_SETTING } from "@/entities/client";
import {
    DEFAULT_REPLAY_PREFS,
    type LoadedReplayScreen,
    OBSERVE_REOPEN_MS,
    OBSERVE_RESULT_HOLD_MS,
    OBSERVE_SILENCE_MS,
    type ObserveOpening,
    type ReplayPageEffect,
    type ReplayPageInput,
    type ReplayScreen,
    canStep,
    loadedReplayDisplay,
    replayPageDeadline,
} from "@/entities/replay";
import { HELD_PANEL_DELAY_MS, STICKER_MS, readReplayFile } from "@/entities/table";
import { FOUR_PLAYER } from "@/shared/game-mode";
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

const KEYS_HIDDEN_FROM_OBSERVERS: ReadonlySet<number> = new Set([
    WIRE_KEY.SEED,
    WIRE_KEY.WALL,
    WIRE_KEY.WALL_SALT,
]);

function observeRecords(name: string): readonly Uint8Array[] {
    const file = readReplayFile(engineReplayBytes(name));
    assert(file.ok);
    return file.lines.map(({ raw }) =>
        encodeReplayRecords([
            Object.fromEntries(
                Object.entries(raw).filter(([key]) => !KEYS_HIDDEN_FROM_OBSERVERS.has(Number(key))),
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

interface AnswerOptions {
    readonly availableInMs?: number;
    readonly ended?: boolean;
    readonly opening?: ObserveOpening;
    readonly stickers?: ObserveAnswer["stickers"];
}

/** A message carrying records `from` up to `to` of the stream, the version record first when from 0. */
function answer(
    records: readonly Uint8Array[],
    [from, to]: readonly [number, number],
    {
        availableInMs = 0,
        ended = false,
        opening = OBSERVE_OPENING,
        stickers = [],
    }: AnswerOptions = {},
): ReplayPageInput {
    const carried = records.slice(from, to);
    return {
        answer: {
            availableInMs,
            delayMs: 300_000,
            ended,
            gameType: GAME_TYPE.HANCHAN,
            mode: FOUR_PLAYER,
            next: from + carried.length,
            players: PLAYERS,
            records: joinBytes(
                from === 0 && carried.length > 0 ? [VERSION_RECORD, ...carried] : carried,
            ),
            stickers,
        },
        kind: "observe_answered",
        opening,
    };
}

const TICK: ReplayPageInput = { kind: "tick" };

/** Tick at `at` until nothing more is due then, keeping every effect asked. */
function settleAt(
    screen: ReplayScreen,
    at: number,
): { readonly screen: ReplayScreen; readonly effects: readonly ReplayPageEffect[] } {
    let shown = screen;
    const effects: ReplayPageEffect[] = [];
    for (
        let due = replayPageDeadline(shown);
        due !== null && due <= at;
        due = replayPageDeadline(shown)
    ) {
        const ticked = step(shown, TICK, at);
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

function started(): ReplayScreen {
    return step(LOADING, { kind: "observe_started" }).screen;
}

/** A viewer who came late to `name` at 0, the stream standing before its first round's result. */
function beforeResult(name: string): {
    readonly records: readonly Uint8Array[];
    readonly roundEnd: number;
    readonly shown: ReplayScreen;
} {
    const records = observeRecords(name);
    const roundEnd = recordIndex(name, EVENT_TYPE.ROUND_END);
    const { screen: shown } = step(started(), answer(records, [0, roundEnd]));
    return { records, roundEnd, shown };
}

function opens(effects: readonly ReplayPageEffect[]): readonly ReplayPageEffect[] {
    return effects.filter((effect) => effect.kind === "open_observe");
}

function readUntilOf(screen: ReplayScreen): number {
    const { resultHold } = loaded(screen).autoplay;
    assert(resultHold !== null);
    return resultHold.readUntil;
}

function doubleRonThenNextRound(): readonly Uint8Array[] {
    const deal = recordIndex("full_game", EVENT_TYPE.ROUND_STARTED);
    const roundEnd = recordIndex("double_ron", EVENT_TYPE.ROUND_END);
    return [
        ...observeRecords("double_ron").slice(0, roundEnd + 1),
        ...observeRecords("full_game").slice(deal, deal + 20),
    ];
}

function readsBothWinners(screen: ReplayScreen, stop: number): ReplayScreen {
    let shown = screen;
    for (const page of [0, 1]) {
        const read = readUntilOf(shown);
        expect(cursorOf(settleAt(shown, read - 1).screen)).toEqual({ page, stop });
        shown = settleAt(shown, read).screen;
    }
    return shown;
}

function cursorOf(screen: ReplayScreen): LoadedReplayScreen["view"]["cursor"] {
    return loaded(screen).view.cursor;
}

describe("stepReplayPage - observe", () => {
    it("counts down over the players with no records, then opens on the first deal and plays on as the page hides", () => {
        const records = observeRecords("pao");
        const opening = step(LOADING, { kind: "observe_started" });
        const counting = step(
            opening.screen,
            answer(records, [0, 0], { availableInMs: 2500 }),
            100,
        ).screen;
        const redrawn = step(counting, TICK, 600).screen;
        const deal = recordIndex("pao", EVENT_TYPE.ROUND_STARTED);
        const shown = step(redrawn, answer(records, [0, deal + 1]), 2600).screen;

        expect(opening.effects).toEqual([{ from: 0, kind: "open_observe" }]);
        assert(counting.kind === "observe_waiting" && redrawn.kind === "observe_waiting");
        expect(counting.countdown).toMatchObject({ players: PLAYERS, remainingMs: 2500 });
        expect(redrawn.countdown?.remainingMs).toBe(2000);
        const { autoplay, replay, seating, view } = loaded(shown);
        expect(view).toEqual({ bottomSeat: replay.firstDealerSeat, cursor: replay.opening });
        expect([autoplay.playing, seating]).toEqual([true, false]);
        expect(loaded(step(shown, { kind: "page_hide" }, 2700).screen).autoplay).toEqual(autoplay);
    });

    it("plays each move the moment it arrives, one stop at a time, keeping the seat the viewer turned to", () => {
        const records = observeRecords("pao");
        const draw = recordIndex("pao", EVENT_TYPE.DRAW);
        const late = step(started(), answer(records, [0, draw + 1])).screen;
        const viewed = step(late, { kind: "view_position", position: "right" }, 10).screen;
        const arrived = step(viewed, answer(records, [draw + 1, draw + 3]), 5000).screen;
        const first = cursorOf(late).stop;

        expect(cursorOf(late)).toEqual(lastCursor(late));
        expect(replayPageDeadline(arrived)).toBe(5000);
        const { screens } = script(arrived, [
            [TICK, 5000],
            [TICK, 5000],
        ]);
        expect(screens.map((screen) => cursorOf(screen).stop)).toEqual([first + 1, first + 2]);
        expect(loaded(screens[1]).view.bottomSeat).toBe(loaded(viewed).view.bottomSeat);
        expect(loaded(screens[1]).autoplay).toMatchObject({ dueAt: null, playing: true });
    });

    it("goes straight to the newest stop, playing no sound on the way, when it fell far behind", () => {
        const { records, roundEnd } = beforeResult("pao");
        const draw = recordIndex("pao", EVENT_TYPE.DRAW);
        const opening = { ...OBSERVE_OPENING, soundOn: true };
        const early = step(started(), answer(records, [0, draw + 1], { opening })).screen;
        const back = step(early, answer(records, [draw + 1, roundEnd]), 60_000);

        expect(cursorOf(back.screen)).toEqual(lastCursor(back.screen));
        expect(back.effects).toEqual([]);
        expect(loaded(back.screen).autoplay).toMatchObject({ dueAt: null, playing: true });
    });

    it("shows a round's result until it was read and the next deal arrived, leaving at once for a deal that came later", () => {
        const { records, roundEnd, shown } = beforeResult("full_game");
        const deal = recordIndex("full_game", EVENT_TYPE.ROUND_STARTED, roundEnd);
        const result = settleAt(step(shown, answer(records, [roundEnd, deal]), 1000).screen, 1000);
        const { resultStop } = loaded(result.screen).replay.navigation.rounds[0];
        const read = readUntilOf(result.screen);

        expect(cursorOf(result.screen)).toEqual({ page: 0, stop: resultStop });
        const waited = settleAt(result.screen, 1000 + OBSERVE_SILENCE_MS - 1).screen;
        expect(cursorOf(waited).stop).toBe(resultStop);
        const early = step(result.screen, answer(records, [deal, deal + 1]), 1500).screen;
        expect(cursorOf(settleAt(early, read - 1).screen).stop).toBe(resultStop);
        expect(where(settleAt(early, read).screen)).toEqual({ page: 0, round: 1, step: 0 });
        const late = step(result.screen, answer(records, [deal, deal + 1]), read + 1).screen;
        expect(where(settleAt(late, read + 1).screen)).toEqual({ page: 0, round: 1, step: 0 });
    });

    it("lets every winner of a double ron be read though the next round is far ahead, then goes straight to the newest stop", () => {
        const { roundEnd, shown } = beforeResult("double_ron");
        const stream = doubleRonThenNextRound();
        const result = settleAt(
            step(shown, answer(stream, [roundEnd, roundEnd + 1]), 1000).screen,
            1000,
        ).screen;
        const ahead = step(result, answer(stream, [roundEnd + 1, stream.length]), 1500).screen;
        const read = readsBothWinners(ahead, cursorOf(result).stop);

        expect(cursorOf(read)).toEqual(lastCursor(read));
    });

    it("shows a viewer who joins at a double ron, or falls far behind and catches up on it, both winners", () => {
        const { roundEnd } = beforeResult("double_ron");
        const stream = doubleRonThenNextRound();
        const draw = recordIndex("double_ron", EVENT_TYPE.DRAW);
        const behind = step(started(), answer(stream, [0, draw + 1])).screen;
        const joined = step(started(), answer(stream, [0, roundEnd + 1]), 1000).screen;
        const jumped = step(behind, answer(stream, [draw + 1, roundEnd + 1]), 1000).screen;
        for (const atResult of [joined, jumped]) {
            const dealt = step(atResult, answer(stream, [roundEnd + 1, roundEnd + 2]), 1500).screen;
            const read = readsBothWinners(dealt, cursorOf(atResult).stop);

            expect(where(read)).toEqual({ page: 0, round: 1, step: 0 });
        }
    });

    it("turns a double ron's pages on their hold while no deal has come", () => {
        const { records, roundEnd, shown } = beforeResult("double_ron");
        const result = settleAt(
            step(shown, answer(records, [roundEnd, records.length]), 1000).screen,
            1000,
        ).screen;
        const turned = 1000 + HELD_PANEL_DELAY_MS + OBSERVE_RESULT_HOLD_MS;

        expect(cursorOf(result).page).toBe(0);
        expect(cursorOf(settleAt(result, turned - 1).screen).page).toBe(0);
        expect(cursorOf(settleAt(result, turned).screen).page).toBe(1);
    });

    it("ignores every move of the cursor and autoplay's switch, the next seat's view still turning", () => {
        const { shown } = beforeResult("pao");
        const moves: readonly ReplayPageInput[] = [
            { command: "prev", kind: "key", repeat: false },
            { command: "play", kind: "key", repeat: false },
            { deltaPx: -400, kind: "wheel" },
            { direction: "prev", kind: "step_press", primary: true },
            { cursor: { page: 0, stop: 1 }, kind: "select_round" },
            { kind: "toggle_play" },
        ];
        const viewed = step(shown, { command: "view", kind: "key", repeat: false }, 2300);

        expect(moves.filter((input) => step(shown, input, 2300).screen !== shown)).toEqual([]);
        expect(canStep(shown, "prev")).toBe(false);
        expect(loaded(viewed.screen).view.bottomSeat).toBe((loaded(shown).view.bottomSeat + 1) % 4);
    });

    it("shows a sticker as late as it is old, for the rest of its time, and never one past it", () => {
        const { records, roundEnd, shown } = beforeResult("pao");
        const received = step(
            shown,
            answer(records, [roundEnd, roundEnd], {
                stickers: [
                    { ageMs: STICKER_MS, character: 1, seat: 1, sticker: 1 },
                    { ageMs: 500, character: 2, seat: 2, sticker: 3 },
                ],
            }),
            3000,
        ).screen;
        const endsAt = 2500 + STICKER_MS;

        expect(observeOf(received).shownStickers).toEqual([
            { at: 2500, character: 2, lateMs: 500, seat: 2, sticker: 3 },
        ]);
        expect(cursorOf(received)).toEqual(cursorOf(shown));
        expect(observeOf(step(received, TICK, endsAt - 1).screen).shownStickers).toHaveLength(1);
        expect(observeOf(step(received, TICK, endsAt).screen).shownStickers).toEqual([]);
    });

    it("opens the stream again from its cursor once it was lost or fell silent, the board kept", () => {
        const { roundEnd, shown } = beforeResult("pao");
        const lost = step(shown, { gone: false, kind: "observe_lost" }, 3000).screen;
        const reopened = [{ from: roundEnd, kind: "open_observe" }];

        expect(opens(settleAt(lost, 3000 + OBSERVE_REOPEN_MS - 1).effects)).toEqual([]);
        expect(opens(settleAt(lost, 3000 + OBSERVE_REOPEN_MS).effects)).toEqual(reopened);
        expect(opens(settleAt(shown, OBSERVE_SILENCE_MS - 1).effects)).toEqual([]);
        expect(opens(settleAt(shown, OBSERVE_SILENCE_MS).effects)).toEqual(reopened);
        expect(loaded(lost).view).toEqual(loaded(shown).view);
    });

    it("opens nothing again once the stream ended or the game is gone, its autoplay stopped at the newest stop", () => {
        const { records, roundEnd, shown } = beforeResult("pao");
        const rest = answer(records, [roundEnd, records.length], { ended: true });
        const atResult = settleAt(step(shown, rest, 1000).screen, 1000).screen;
        const ended = settleAt(atResult, 60_000).screen;
        const closed = step(ended, { gone: false, kind: "observe_lost" }, 60_001).screen;
        const gone = step(shown, { gone: true, kind: "observe_lost" }, 3000).screen;

        expect(loaded(ended).replay.navigation.complete).toBe(true);
        expect(observeOf(gone).gone).toBe(true);
        expect(loadedReplayDisplay(loaded(gone))).toMatchObject({
            endNotice: null,
            stream: "gone",
        });
        for (const screen of [closed, gone]) {
            expect(cursorOf(screen)).toEqual(lastCursor(screen));
            expect(loaded(screen).autoplay.playing).toBe(false);
            expect(replayPageDeadline(screen)).toBeNull();
        }
        expect(step(started(), { gone: true, kind: "observe_lost" }, 10).screen.kind).toBe(
            "observe_gone",
        );
    });
});

function lastCursor(screen: ReplayScreen): { readonly stop: number; readonly page: number } {
    const { stops } = loaded(screen).replay.navigation;
    const stop = stops.length - 1;
    return { page: stops[stop].pages - 1, stop };
}
