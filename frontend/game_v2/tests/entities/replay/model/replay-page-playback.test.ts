import { describe, expect, it } from "vitest";

import { WRITE_ADDRESS, loaded, opened, script, step, where } from "#tests/fixtures/replay-page";
import {
    HOLD_DELAY_MS,
    HOLD_REPEAT_MS,
    type ReplayPageEffect,
    type ReplayScreen,
    WHEEL_RESULT_HOLD_MS,
    pendingSoundsAfter,
    replayPageDeadline,
} from "@/entities/replay";
import { HELD_PANEL_DELAY_MS } from "@/entities/table";

/** Tick at each deadline the screen holds until it holds none, at most `limit` times. */
function tickThrough(screen: ReplayScreen, limit = 50): ReplayScreen {
    const due = replayPageDeadline(screen);
    return due === null || limit === 0
        ? screen
        : tickThrough(step(screen, { kind: "tick" }, due).screen, limit - 1);
}

describe("stepReplayPage - autoplay", () => {
    it("plays on and pauses on a round's result, moving on from it when played again", () => {
        const start = step(opened("double_ron_on_honba", "?round=0&step=137"), {
            kind: "toggle_play",
        }).screen;
        const early = step(start, { kind: "tick" }, (replayPageDeadline(start) ?? 0) - 1).screen;
        const paused = tickThrough(start);
        const moved = tickThrough(step(paused, { kind: "toggle_play" }, 10_000).screen, 1);

        expect(early).toBe(start);
        expect(where(paused)).toEqual({ page: 0, round: 0, step: 140 });
        expect(loaded(paused).autoplay.playing).toBe(false);
        expect(where(moved)).toEqual({ page: 0, round: 1, step: 0 });
        expect(loaded(moved).autoplay.playing).toBe(true);
    });

    it("switches autoplay, the view and the hands once per press however long the key is held", () => {
        const start = opened("riichi");
        const { effects, screens } = script(
            start,
            (["play", "hands", "view"] as const).flatMap((command) => [
                [{ command, kind: "key", repeat: false }, 0] as const,
                [{ command, kind: "key", repeat: true }, 30] as const,
            ]),
        );
        const end = loaded(screens.at(-1) ?? start);

        expect(end.autoplay.playing).toBe(true);
        expect(end.hideHands).toBe(true);
        expect(end.view.bottomSeat).toBe((start.view.bottomSeat + 1) % start.replay.seatCount);
        expect(effects).toEqual([
            {
                kind: "save_prefs",
                prefs: { hideHands: true, showHints: true, showRonpai: true, showTsumogiri: true },
            },
            WRITE_ADDRESS,
        ]);
    });

    it("stops autoplay and a hold as the page hides, writing nothing", () => {
        const playing = step(opened("riichi"), { kind: "toggle_play" }).screen;
        const held = step(opened("riichi"), {
            direction: "next",
            kind: "step_press",
            primary: true,
        }).screen;

        const hidden = [playing, held].map((screen) => step(screen, { kind: "page_hide" }));

        expect(hidden.map(({ effects, screen }) => [replayPageDeadline(screen), effects])).toEqual([
            [null, []],
            [null, []],
        ]);
    });
});

/** The sounds a step asks the view to play. */
function soundsOf(effects: readonly ReplayPageEffect[]): readonly string[] {
    return effects.flatMap((effect) => (effect.kind === "play_sounds" ? effect.cues : []));
}

describe("stepReplayPage - sound", () => {
    it("plays a step on's sounds, a riichi's with its discard's click, and none for a step back, a jump or with the sound off, landing those still to sound on the next step on and dropping them on any other move", () => {
        const soundOn = opened("riichi", "?round=0&step=10", { soundOn: true });
        const soundOff = opened("riichi", "?round=0&step=10", { soundOn: false });
        const next = { command: "next", kind: "key", repeat: false } as const;
        const stepped = step(soundOn, next);
        const back = step(stepped.screen, { command: "prev", kind: "key", repeat: false });
        const jumpTo = { page: 0, stop: soundOn.view.cursor.stop + 2 };
        const jumped = step(soundOn, { cursor: jumpTo, kind: "move" });
        const silent = step(soundOff, next);

        expect(soundOn.seating).toBe(true);
        expect(soundOff.seating).toBe(false);
        expect([stepped, back, jumped, silent].map(({ effects }) => soundsOf(effects))).toEqual([
            ["discard", "yuki.riichi"],
            [],
            [],
            [],
        ]);
        expect(
            [
                [soundOn, stepped.screen],
                [stepped.screen, back.screen],
                [soundOn, jumped.screen],
                [soundOn, soundOn],
                [soundOff, silent.screen],
            ].map(([shown, moved]) => pendingSoundsAfter(shown, moved)),
        ).toEqual(["land", "drop", "drop", "keep", "drop"]);
    });
});

describe("stepReplayPage - hold and wheel", () => {
    it("repeats a held step button after a delay and on a beat, ending at a round's result", () => {
        const pressed = step(opened("double_ron_on_honba", "?round=0&step=136"), {
            direction: "next",
            kind: "step_press",
            primary: true,
        }).screen;

        const { screens } = script(pressed, [
            [{ kind: "tick" }, HOLD_DELAY_MS - 1],
            [{ kind: "tick" }, HOLD_DELAY_MS],
            [{ kind: "tick" }, HOLD_DELAY_MS + HOLD_REPEAT_MS],
            [{ kind: "tick" }, HOLD_DELAY_MS + 2 * HOLD_REPEAT_MS],
            [{ kind: "tick" }, HOLD_DELAY_MS + 3 * HOLD_REPEAT_MS],
        ]);

        expect(where(pressed)).toEqual({ page: 0, round: 0, step: 137 });
        expect(replayPageDeadline(pressed)).toBe(HOLD_DELAY_MS);
        expect(screens.map((screen) => [where(screen), replayPageDeadline(screen)])).toEqual([
            [{ page: 0, round: 0, step: 137 }, HOLD_DELAY_MS],
            [{ page: 0, round: 0, step: 138 }, HOLD_DELAY_MS + HOLD_REPEAT_MS],
            [{ page: 0, round: 0, step: 139 }, HOLD_DELAY_MS + 2 * HOLD_REPEAT_MS],
            [{ page: 0, round: 0, step: 140 }, HOLD_DELAY_MS + 3 * HOLD_REPEAT_MS],
            [{ page: 0, round: 0, step: 140 }, null],
        ]);
    });

    it("drops a hold when another move takes over or autoplay starts", () => {
        const press = {
            direction: "next",
            kind: "step_press",
            primary: true,
        } as const;
        const { screens } = script(opened("riichi", "?round=0&step=5"), [
            [press, 0],
            [{ command: "prev", kind: "key", repeat: false }, 10],
            [press, 20],
            [{ kind: "toggle_play" }, 30],
        ]);
        const [, moved, , playing] = screens.map(loaded);

        expect(where(moved)).toEqual({ page: 0, round: 0, step: 5 });
        expect(moved.hold).toBeNull();
        expect(replayPageDeadline(moved)).toBeNull();
        expect(playing.hold).toBeNull();
        expect(playing.autoplay.playing).toBe(true);
    });

    it("leaves the click to step after a cancelled press, and takes no step from a press of another button", () => {
        const start = opened("riichi");
        const { screens } = script(start, [
            [{ direction: "next", kind: "step_press", primary: true }, 0],
            [{ cancelled: true, kind: "hold_end" }, 10],
            [{ direction: "next", kind: "step_click" }, 10],
            [{ direction: "next", kind: "step_press", primary: false }, 20],
        ]);

        expect(screens.map(where)).toEqual([
            { page: 0, round: 0, step: 1 },
            { page: 0, round: 0, step: 1 },
            { page: 0, round: 0, step: 2 },
            { page: 0, round: 0, step: 2 },
        ]);
        expect(loaded(screens[3]).hold).toBeNull();
    });

    it("leaves the screen as it was on a wheel back from the first stop", () => {
        const start = opened("riichi", "?round=0&step=0");
        const wheeled = step(start, { deltaPx: -100, kind: "wheel" });

        expect(start.seating).toBe(false);
        expect(wheeled).toEqual({ effects: [], screen: start });
    });

    it("holds a win's result under a turning wheel until it has shown for a beat, then turns its page", () => {
        const shown = HELD_PANEL_DELAY_MS + WHEEL_RESULT_HOLD_MS;
        const times = Array.from({ length: shown / 100 + 2 }, (_unused, index) => index * 100);
        const { screens } = script(
            opened("double_ron", "?round=0&step=9"),
            times.map((at) => [{ deltaPx: 100, kind: "wheel" }, at] as const),
        );
        const pages = screens.map(where);

        expect(pages[0]).toEqual({ page: 0, round: 0, step: 10 });
        expect(times[pages.findIndex(({ page }) => page === 1)]).toBe(shown);
        expect(pages.at(-1)).toEqual({ page: 1, round: 0, step: 10 });
    });
});
