import { nothing, render } from "lit-html";
import { describe, expect, it } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { SANMA_SCENARIO_NAMES, loadSanmaScenario } from "#tests/fixtures/sanma";
import { runClean } from "#tests/fixtures/scenario-runs";
import { loadSeatScenario } from "#tests/fixtures/seat-transcripts";
import {
    type InputSetting,
    NO_PLAY_UI,
    PlayBoard,
    type PlayUi,
    type SeatScenario,
    playDisplay,
    timelineStates,
} from "@/entities/client";
import { SEAT_TRANSCRIPTS } from "@/fixtures/seat-transcripts";

const LONGEST_GAME_TIMEOUT_MS = 30_000;
const PAGE_CLOCK = steadyClockOn(new ManualClock());

const EVERY_INPUT_ON: Required<InputSetting> = {
    discardClicks: "two",
    doubleClick: true,
    keyHints: true,
    rightClick: true,
};

const SETTINGS: readonly PlayUi[] = [
    NO_PLAY_UI,
    {
        ...NO_PLAY_UI,
        animationsOn: true,
        input: EVERY_INPUT_ON,
        soundOn: true,
        stickersOn: true,
        switchNames: true,
    },
];

function seatCountsDrawn(scenario: SeatScenario, ui: PlayUi): readonly number[] {
    const host = document.createElement("div");
    const dealt = timelineStates(runClean(scenario).timeline).filter(
        ({ table }) => table.players.length > 0,
    );
    const counts = dealt.map((state) => {
        render(
            PlayBoard({
                clock: PAGE_CLOCK,
                display: playDisplay(state, ui),
                links: {
                    achievements: "/achievements",
                    confirm: "/games/g/continue",
                    replay: "/play/history/g",
                },
                onBoardAppearance: () => {},
                onCommand: () => {},
                onLanguage: () => {},
                onWinds: () => {},
            }),
            host,
        );
        return host.querySelectorAll(".nameplate").length;
    });
    render(nothing, host);
    return [...new Set(counts)];
}

describe("PlayBoard at every step of a generated transcript, with default settings and with all on", () => {
    it.each([...SEAT_TRANSCRIPTS.keys()])(
        "draws the four seats of %s",
        (name) => {
            const { scenario } = loadSeatScenario(name);
            for (const ui of SETTINGS) {
                expect(seatCountsDrawn(scenario, ui)).toEqual([4]);
            }
        },
        LONGEST_GAME_TIMEOUT_MS,
    );

    it.each(SANMA_SCENARIO_NAMES)(
        "draws the three seats of %s",
        (name) => {
            const { scenario } = loadSanmaScenario(name);
            for (const ui of SETTINGS) {
                expect(seatCountsDrawn(scenario, ui)).toEqual([3]);
            }
        },
        LONGEST_GAME_TIMEOUT_MS,
    );
});
