import { describe, expect, it } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { type SoundCue } from "@/entities/client";
import { DISCARD_LANDING_MS, DRAW_HOLD_MS } from "@/entities/table";
import { type DiscardLanding, LandingClacks } from "@/views/landing-clacks";

function heardBy(
    clock: ManualClock,
    played: readonly SoundCue[],
    times: readonly number[],
): readonly SoundCue[][] {
    return times.map((at) => {
        clock.advanceTo(at);
        return [...played];
    });
}

const LANDING = DISCARD_LANDING_MS;
const TICK = DISCARD_LANDING_MS + DRAW_HOLD_MS;

describe("LandingClacks", () => {
    it.each<{
        readonly case: string;
        readonly landing: DiscardLanding;
        readonly answerAt: number;
        readonly drawAt?: number;
        readonly heard: readonly (readonly [number, readonly SoundCue[]])[];
    }>([
        {
            answerAt: 0,
            case: "a flight from the answer",
            heard: [
                [LANDING - 1, []],
                [LANDING, ["discard"]],
                [TICK - 1, ["discard"]],
                [TICK, ["discard", "draw"]],
            ],
            landing: { kind: "flight" },
        },
        {
            answerAt: 0,
            case: "no motion",
            heard: [
                [0, ["discard"]],
                [DRAW_HOLD_MS - 1, ["discard"]],
                [DRAW_HOLD_MS, ["discard", "draw"]],
            ],
            landing: { kind: "motionless" },
        },
        {
            answerAt: LANDING / 2,
            case: "an adopted discard answered before its predicted landing",
            heard: [
                [LANDING - 1, []],
                [LANDING, ["discard"]],
                [TICK - 1, ["discard"]],
                [TICK, ["discard", "draw"]],
            ],
            landing: { kind: "adopted", sentAt: 0 },
        },
        {
            answerAt: LANDING + 100,
            case: "an adopted discard answered after its predicted landing",
            heard: [
                [LANDING + 100, ["discard"]],
                [TICK - 1, ["discard"]],
                [TICK, ["discard", "draw"]],
            ],
            landing: { kind: "adopted", sentAt: 0 },
        },
        {
            answerAt: LANDING + 100,
            case: "an adopted discard whose draw arrives after its late answer",
            drawAt: LANDING + 200,
            heard: [
                [LANDING + 200, ["discard"]],
                [TICK - 1, ["discard"]],
                [TICK, ["discard", "draw"]],
            ],
            landing: { kind: "adopted", sentAt: 0 },
        },
        {
            answerAt: 100,
            case: "a replaced discard",
            heard: [[100, ["discard", "draw"]]],
            landing: { kind: "replaced" },
        },
    ])(
        "clacks a discard on its landing and ticks the draw that follows once the hold after it passes ($case)",
        ({ answerAt, drawAt, heard, landing }) => {
            const clock = new ManualClock();
            const played: SoundCue[] = [];
            const clacks = new LandingClacks(steadyClockOn(clock), {
                play: (cue) => played.push(cue),
                setting: { load: () => ({ sound_on: true }), save: () => {} },
            });

            clock.advanceTo(answerAt);
            clacks.play(["discard"], landing);
            clock.advanceTo(drawAt ?? answerAt);
            clacks.play(["draw"], landing);

            expect(
                heardBy(
                    clock,
                    played,
                    heard.map(([at]) => at),
                ),
            ).toEqual(heard.map(([, cues]) => cues));
        },
    );
});
