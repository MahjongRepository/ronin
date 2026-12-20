import { assert, describe, expect, it } from "vitest";

import {
    LOADING,
    WRITE_ADDRESS,
    loaded,
    opened,
    openedReplay,
    script,
    step,
    where,
} from "#tests/fixtures/replay-page";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { sanmaReplayBytes } from "#tests/fixtures/sanma";
import { DEFAULT_INPUT_SETTING } from "@/entities/client";
import {
    DEFAULT_REPLAY_PREFS,
    HOLD_DELAY_MS,
    type LoadedReplayScreen,
    type ReplayPageInput,
    type ReplayScreen,
    replayPageDeadline,
    roundPosition,
    stepReplayPage,
} from "@/entities/replay";
import { CALLOUT_MS } from "@/entities/table";

/** The first stop that shows calls: a replay's first meld. */
function firstCallStop(screen: LoadedReplayScreen): number {
    const { events, navigation } = screen.replay;
    return navigation.stops.findIndex((stop) => events[stop.moveEntry].type === "meld");
}

/** The stop whose calls the screen shows and whether the board reads them out. */
function shownCallOf(screen: ReplayScreen): [number, boolean] | null {
    const { shownCall } = loaded(screen);
    return shownCall === null ? null : [shownCall.stop, shownCall.announce];
}

describe("stepReplayPage - loading", () => {
    it("takes the load's wait, its unreachable server and its fetch only while loading, never once the replay shows", () => {
        const shown = opened("riichi");
        const staleFetch: ReplayPageInput = {
            fetched: { content: engineReplayBytes("riichi"), ok: true },
            kind: "fetched",
            opening: {
                animationsOn: true,
                autoplay: true,
                input: DEFAULT_INPUT_SETTING,
                keepAutoWin: false,
                prefs: DEFAULT_REPLAY_PREFS,
                roundListOpen: false,
                search: "",
                soundOn: false,
                stickersOn: true,
            },
        };

        expect(step(LOADING, { kind: "load_waiting" }).screen).toEqual({
            kind: "loading",
            waiting: true,
        });
        expect(step(LOADING, { kind: "load_unreachable" }).screen).toEqual({
            failure: { kind: "unreachable" },
            kind: "failed",
        });
        expect(step(shown, { kind: "load_waiting" }).screen).toBe(shown);
        expect(step(shown, { kind: "load_unreachable" }).screen).toBe(shown);
        expect(step(shown, staleFetch)).toEqual({ effects: [], screen: shown });
    });

    it("opens where the address says and writes it, with autoplay armed from the opening when asked", () => {
        const paused = opened("riichi", "?round=0&step=5");
        const { effects, screen } = stepReplayPage(LOADING, {
            at: 1000,
            fetched: { content: engineReplayBytes("riichi"), ok: true },
            kind: "fetched",
            opening: {
                animationsOn: true,
                autoplay: true,
                input: DEFAULT_INPUT_SETTING,
                keepAutoWin: false,
                prefs: { ...DEFAULT_REPLAY_PREFS, hideHands: true },
                roundListOpen: false,
                search: "",
                soundOn: false,
                stickersOn: true,
            },
        });

        expect(where(paused)).toEqual({ page: 0, round: 0, step: 5 });
        expect(replayPageDeadline(paused)).toBeNull();
        expect(effects).toEqual([WRITE_ADDRESS]);
        expect(loaded(screen).hideHands).toBe(true);
        expect(replayPageDeadline(screen)).toBe(2600);
    });

    it("shows the failure screen from a playing replay, its deadline dropped, and loads again on a retry", () => {
        const playing = step(opened("riichi"), { kind: "toggle_play" }).screen;

        const failed = step(playing, { kind: "show_failed" }).screen;

        expect(failed).toEqual({ failure: { kind: "show_failed" }, kind: "failed" });
        expect(replayPageDeadline(failed)).toBeNull();
        expect(step(failed, { kind: "load_started" }).screen).toEqual(LOADING);
    });
});

describe("stepReplayPage - moving", () => {
    it("pauses a held key at a round's result, where a fresh press moves on", () => {
        const { screens } = script(opened("double_ron_on_honba", "?round=0&step=139"), [
            [{ command: "next", kind: "key", repeat: true }, 0],
            [{ command: "next", kind: "key", repeat: true }, 30],
            [{ command: "next", kind: "key", repeat: false }, 60],
        ]);

        expect(screens.map(where)).toEqual([
            { page: 0, round: 0, step: 140 },
            { page: 0, round: 0, step: 140 },
            { page: 0, round: 1, step: 0 },
        ]);
    });

    it("keeps a call showing as the reader moves on until its time is up, never back before it", () => {
        const start = opened("kans");
        const kan = firstCallStop(start);
        const next = { command: "next", kind: "key", repeat: false } as const;
        const onKan = step(start, { cursor: { page: 0, stop: kan }, kind: "move" }).screen;
        const movedOn = step(onKan, next, 1000).screen;
        const late = step(onKan, next, CALLOUT_MS).screen;
        const back = step(
            movedOn,
            { cursor: { page: 0, stop: kan - 1 }, kind: "move" },
            1000,
        ).screen;

        expect(
            [onKan, movedOn, late, back].map((screen) => loaded(screen).shownCall?.stop ?? null),
        ).toEqual([kan, kan, null, null]);
    });

    it("announces a call shown by a step on or back and by autoplay", () => {
        const start = opened("kans");
        const kan = firstCallStop(start);
        const before = step(start, { cursor: { page: 0, stop: kan - 1 }, kind: "move" }).screen;
        const after = step(start, { cursor: { page: 0, stop: kan + 1 }, kind: "move" }).screen;
        const playing = step(before, { kind: "toggle_play" }).screen;

        const shown = [
            step(before, { direction: "next", kind: "step_press", primary: true }).screen,
            step(before, { command: "next", kind: "key", repeat: false }).screen,
            step(after, { direction: "prev", kind: "step_click" }).screen,
            step(playing, { kind: "tick" }, replayPageDeadline(playing) ?? 0).screen,
        ];

        expect(shown.map(shownCallOf)).toEqual(shown.map(() => [kan, true]));
    });

    it("shows a call reached by a jump, a held Next or the wheel without announcing it", () => {
        const start = opened("kans");
        const kan = firstCallStop(start);
        const { round, step: at } = roundPosition(start.replay.navigation, { page: 0, stop: kan });
        const twoBefore = step(start, { cursor: { page: 0, stop: kan - 2 }, kind: "move" }).screen;
        const before = step(start, { cursor: { page: 0, stop: kan - 1 }, kind: "move" }).screen;
        const pressed = step(twoBefore, {
            direction: "next",
            kind: "step_press",
            primary: true,
        }).screen;

        const shown = [
            opened("kans", `?round=${round}&step=${at}`),
            step(start, { cursor: { page: 0, stop: kan }, kind: "move" }).screen,
            step(pressed, { kind: "tick" }, HOLD_DELAY_MS).screen,
            step(before, { command: "next", kind: "key", repeat: true }).screen,
            step(before, { deltaPx: 100, kind: "wheel" }).screen,
        ];

        expect(shown.map(shownCallOf)).toEqual(shown.map(() => [kan, false]));
    });

    it("keeps a silently shown call silent when the reader steps on while it still shows", () => {
        const start = opened("kans");
        const kan = firstCallStop(start);
        const onKan = step(start, { cursor: { page: 0, stop: kan }, kind: "move" }).screen;

        const movedOn = step(onKan, { command: "next", kind: "key", repeat: false }, 1000).screen;

        expect(shownCallOf(movedOn)).toEqual([kan, false]);
    });

    it("stages a result a move of one stop forward reached, kept as its pages turn, and no other", () => {
        const start = opened("double_ron_on_honba");
        const [{ resultStop: result }] = start.replay.navigation.rounds;
        assert(result !== null);
        const before = step(start, { cursor: { page: 0, stop: result - 1 }, kind: "move" }).screen;
        const after = step(start, { cursor: { page: 0, stop: result + 1 }, kind: "move" }).screen;
        const playing = step(before, { kind: "toggle_play" }).screen;
        const stepped = step(before, { command: "next", kind: "key", repeat: false }).screen;

        const shown = [
            stepped,
            step(stepped, { kind: "result_page", page: 1, point: null }).screen,
            step(playing, { kind: "tick" }, replayPageDeadline(playing) ?? 0).screen,
            step(after, { direction: "prev", kind: "step_click" }).screen,
            step(start, { cursor: { page: 0, stop: result }, kind: "move" }).screen,
            step(before, { command: "next", kind: "key", repeat: true }).screen,
            step(before, { deltaPx: 100, kind: "wheel" }).screen,
        ];

        expect(shown.map((screen) => loaded(screen).steppedStop)).toEqual([
            result,
            result,
            result,
            null,
            null,
            result,
            result,
        ]);
    });
});

describe("stepReplayPage - round list", () => {
    it("opens on the current row (on its reason from the status's note), closes back to its toggle, and an outside click dismisses it where the focus is", () => {
        const start = opened("double_ron_on_honba");
        const open = step(start, { kind: "toggle_round_list" }).screen;

        const steps = [
            step(start, { kind: "toggle_round_list" }),
            step(start, { kind: "open_round_list_reason" }),
            step(open, { kind: "toggle_round_list" }),
            step(open, { kind: "close_round_list" }),
            step(open, { kind: "dismiss_round_list" }),
        ];

        expect(steps.map(({ effects, screen }) => [loaded(screen).roundListOpen, effects])).toEqual(
            [
                [true, [{ kind: "focus", target: "current_round" }]],
                [true, [{ kind: "focus", target: "round_list_reason" }]],
                [false, [{ kind: "focus", target: "round_list_toggle" }]],
                [false, [{ kind: "focus", target: "round_list_toggle" }]],
                [false, []],
            ],
        );
        expect(step(start, { kind: "dismiss_round_list" }).screen).toBe(start);
    });
});

describe("stepReplayPage - a plate pressed at a table of three", () => {
    it("views from the seat that sits there, the vacant side passed over", () => {
        const { replay } = openedReplay(sanmaReplayBytes("nuki_tsumo"));
        const [east, south, west] = [0, 1, 2].map((turns) => (replay.firstDealerSeat + turns) % 3);
        const fromWest = openedReplay(
            sanmaReplayBytes("nuki_tsumo"),
            `?seat=${west}&round=0&step=1`,
        );

        const fromEast = step(fromWest, { kind: "view_position", position: "top" }).screen;
        const fromSouth = step(fromEast, { kind: "view_position", position: "right" }).screen;
        const backWest = step(fromEast, { kind: "view_position", position: "top" }).screen;

        expect(
            [fromWest, fromEast, fromSouth, backWest].map(
                (screen) => loaded(screen).view.bottomSeat,
            ),
        ).toEqual([west, east, south, west]);
    });
});
