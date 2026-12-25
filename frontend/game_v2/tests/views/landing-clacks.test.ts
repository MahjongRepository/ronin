import { describe, expect, it } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { type SoundCue } from "@/entities/client";
import { DISCARD_LANDING_MS, DRAW_HOLD_MS, KAN_SETTLE_MS } from "@/entities/table";
import { type DiscardLanding, LandingClacks, TILE_SOUND_MERGE_MS } from "@/views/landing-clacks";

function setupPlayback() {
    const clock = new ManualClock();
    const played: SoundCue[] = [];
    const clacks = new LandingClacks(steadyClockOn(clock), {
        play: (cue) => played.push(cue),
        setting: { load: () => ({ sound_on: true }), save: () => true },
    });
    return { clacks, clock, played };
}

const LANDING = DISCARD_LANDING_MS;
const TICK = DISCARD_LANDING_MS + DRAW_HOLD_MS;

describe("LandingClacks", () => {
    it.each([
        { announcement: "hiroshi.yakuman", delay: 520, win: "hiroshi.ron" },
        { announcement: "yuki.yakuman", delay: 440, win: "yuki.tsumo" },
    ] as const)("lets $win finish before $announcement", ({ delay, win, announcement }) => {
        const { clock, clacks, played } = setupPlayback();

        clacks.play([win, announcement], { kind: "motionless" });
        expect(played).toEqual([win]);

        clock.advanceTo(delay - 1);
        expect(played).toEqual([win]);

        clock.advanceTo(delay);
        expect(played).toEqual([win, announcement]);
    });

    it("sounds once when the volume's sample meets a real clack, which would clip stacked at full volume", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["discard"], { kind: "motionless" });
        clacks.playVolumeSample();
        expect(played).toEqual(["discard"]);

        clock.advanceTo(TILE_SOUND_MERGE_MS);
        clacks.playVolumeSample();
        expect(played).toEqual(["discard", "discard"]);
    });

    it("clacks a North as its own flight ends and ticks its replacement draw, the decision with it, once the hand has settled too", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["discard", "yuki.kita"], { kind: "flight" });
        clacks.followGather({ clacks: true, landsIn: 130, settlesIn: 230 });
        clock.advanceTo(100);
        clacks.play(["draw", "decision"], { kind: "flight" });
        clock.advanceTo(129);
        expect(played).toEqual(["yuki.kita"]);
        clock.advanceTo(229);
        expect(played).toEqual(["yuki.kita", "discard"]);
        clock.advanceTo(230);
        expect(played).toEqual(["yuki.kita", "discard", "draw", "decision"]);
    });

    it("moves a North's clack and its replacement's tick when the board starts the flight over", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["discard", "yuki.kita"], { kind: "flight" });
        clacks.followGather({ clacks: true, landsIn: 130, settlesIn: 230 });
        clacks.play(["draw"], { kind: "flight" });
        clock.advanceTo(85);
        clacks.followGather({ clacks: true, landsIn: 130, settlesIn: 230 });
        clock.advanceTo(214);
        expect(played).toEqual(["yuki.kita"]);
        clock.advanceTo(314);
        expect(played).toEqual(["yuki.kita", "discard"]);
        clock.advanceTo(315);
        expect(played).toEqual(["yuki.kita", "discard", "draw"]);
    });

    it("keeps the hold of a discard that landed just before a kita for the replacement's tick", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["discard"], { kind: "flight" });
        clock.advanceTo(LANDING);
        clacks.play(["discard", "yuki.kita"], { kind: "flight" });
        clacks.followGather({ clacks: true, landsIn: 130, settlesIn: 230 });
        clacks.play(["draw"], { kind: "flight" });
        clock.advanceTo(TICK - 1);
        expect(played).toEqual(["discard", "yuki.kita", "discard"]);
        clock.advanceTo(TICK);
        expect(played).toEqual(["discard", "yuki.kita", "discard", "draw"]);
    });

    it("ticks a kan's replacement draw as the board shows it, once the kan has settled", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["yuki.kan"], { kind: "flight" });
        clock.advanceTo(150);
        clacks.play(["draw"], { kind: "flight" });
        clock.advanceTo(KAN_SETTLE_MS - 1);
        expect(played).toEqual(["yuki.kan"]);
        clock.advanceTo(KAN_SETTLE_MS);
        expect(played).toEqual(["yuki.kan", "draw"]);
    });

    it.each([
        { drawAt: 150, settlesIn: 130, tickAt: 150 },
        { drawAt: 150, settlesIn: 290, tickAt: 290 },
        { drawAt: 0, settlesIn: 290, tickAt: 290 },
    ])(
        "ticks at $tickAt for a draw at $drawAt when the board says the kan settles in $settlesIn",
        ({ drawAt, settlesIn, tickAt }) => {
            const { clacks, clock, played } = setupPlayback();
            clacks.play(["yuki.kan"], { kind: "flight" });
            if (drawAt > 0) {
                clacks.followGather({ clacks: false, landsIn: settlesIn, settlesIn });
                clock.advanceTo(drawAt);
            }
            clacks.play(["draw", "decision"], { kind: "flight" });
            if (drawAt === 0) {
                clacks.followGather({ clacks: false, landsIn: settlesIn, settlesIn });
            }
            if (tickAt > drawAt) {
                clock.advanceTo(tickAt - 1);
                expect(played).toEqual(["yuki.kan"]);
            }
            clock.advanceTo(tickAt);
            expect(played).toEqual(["yuki.kan", "draw", "decision"]);
        },
    );

    it.each([
        { case: "before", promptAt: 0 },
        { case: "after", promptAt: 50 },
    ])(
        "chimes a chance to rob a kan as its tile lands, for an offer that comes $case the board says when",
        ({ promptAt }) => {
            const { clacks, clock, played } = setupPlayback();
            const gather = { clacks: false, landsIn: 130, settlesIn: 180 };

            clacks.play(["yuki.kan"], { kind: "flight" });
            if (promptAt > 0) {
                clacks.followGather(gather);
                clock.advanceTo(promptAt);
            }
            clacks.play(["decision"], { kind: "flight" });
            if (promptAt === 0) {
                clacks.followGather(gather);
            }
            clock.advanceTo(129);
            expect(played).toEqual(["yuki.kan"]);
            clock.advanceTo(130);
            expect(played).toEqual(["yuki.kan", "decision"]);
        },
    );

    it("never chimes a chance to rob a kan answered before its tile lands, though the flight starts over", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["yuki.kan"], { kind: "flight" });
        clacks.play(["decision"], { kind: "flight" });
        clacks.cancelDecision();
        clacks.followGather({ clacks: false, landsIn: 130, settlesIn: 180 });
        clock.advanceTo(1000);
        expect(played).toEqual(["yuki.kan"]);
    });

    it("drops a kan's replacement tick when its tile is discarded before the board shows it", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["yuki.kan"], { kind: "flight" });
        clock.advanceTo(150);
        clacks.play(["draw"], { kind: "flight" });
        clock.advanceTo(180);
        clacks.play(["discard"], { kind: "flight" });
        clock.advanceTo(180 + DISCARD_LANDING_MS + DRAW_HOLD_MS);
        expect(played).toEqual(["yuki.kan", "discard"]);
    });

    it("keeps a waiting draw's tick on its own time through a pon, whose tiles draw nothing", () => {
        const { clacks, clock, played } = setupPlayback();

        clacks.play(["discard"], { kind: "flight" });
        clock.advanceTo(150);
        clacks.play(["draw"], { kind: "flight" });
        clock.advanceTo(480);
        clacks.play(["yuki.pon"], { kind: "flight" });
        clacks.followGather({ clacks: false, landsIn: 290, settlesIn: 290 });
        clock.advanceTo(TICK);
        expect(played).toEqual(["discard", "yuki.pon", "draw"]);
    });

    it("drops a pending yakuman when the replay steps past the win", () => {
        const { clock, clacks, played } = setupPlayback();

        clacks.play(["hiroshi.tsumo", "hiroshi.yakuman"], { kind: "flight" });
        clacks.landNow();
        clock.advanceTo(1000);
        expect(played).toEqual(["hiroshi.tsumo"]);
    });

    it.each<{
        readonly landing: DiscardLanding;
        readonly heard: readonly (readonly [number, readonly SoundCue[]])[];
    }>([
        {
            heard: [
                [LANDING, ["discard"]],
                [TICK - 1, ["discard"]],
                [TICK, ["discard", "draw", "decision"]],
            ],
            landing: { kind: "flight" },
        },
        {
            heard: [
                [LANDING / 2, ["discard", "decision"]],
                [DRAW_HOLD_MS, ["discard", "decision", "draw"]],
            ],
            landing: { kind: "motionless" },
        },
    ])(
        "chimes a decision its own draw opens as the board shows the drawn tile ($landing.kind)",
        ({ heard, landing }) => {
            const { clock, clacks, played } = setupPlayback();

            clacks.play(["discard"], landing);
            clock.advanceTo(LANDING / 2);
            clacks.play(["draw", "decision"], landing);

            for (const [at, cues] of heard) {
                clock.advanceTo(at);
                expect(played, `at ${at} ms`).toEqual(cues);
            }
        },
    );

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
            const { clock, clacks, played } = setupPlayback();

            clock.advanceTo(answerAt);
            clacks.play(["discard"], landing);
            clock.advanceTo(drawAt ?? answerAt);
            clacks.play(["draw"], landing);

            for (const [at, cues] of heard) {
                clock.advanceTo(at);
                expect(played, `at ${at} ms`).toEqual(cues);
            }
        },
    );

    it.each<{
        readonly case: string;
        readonly stops: readonly (readonly [number, SoundCue])[];
        readonly heard: readonly (readonly [number, readonly SoundCue[]])[];
    }>([
        {
            case: "a fast scroll's draws tick once, after its last landing, never as a burst",
            heard: [
                [480 + DRAW_HOLD_MS - 1, ["draw", "discard", "discard", "discard"]],
                [480 + DRAW_HOLD_MS, ["draw", "discard", "discard", "discard", "draw"]],
                [5000, ["draw", "discard", "discard", "discard", "draw"]],
            ],
            stops: [
                [0, "draw"],
                [80, "discard"],
                [160, "draw"],
                [240, "discard"],
                [320, "draw"],
                [400, "discard"],
                [480, "draw"],
            ],
        },
        {
            case: "a draw stepped past for a discard never ticks after that discard's clack",
            heard: [
                [100 + DRAW_HOLD_MS + 50, ["discard", "discard"]],
                [200 + LANDING + DRAW_HOLD_MS - 1, ["discard", "discard"]],
                [200 + LANDING + DRAW_HOLD_MS, ["discard", "discard", "draw"]],
            ],
            stops: [
                [0, "discard"],
                [100, "draw"],
                [200, "discard"],
                [450, "draw"],
            ],
        },
    ])("steps a replay on: $case", ({ heard, stops }) => {
        const { clock, clacks, played } = setupPlayback();

        for (const [at, cue] of stops) {
            clock.advanceTo(at);
            clacks.landNow();
            clacks.play([cue], { kind: "flight" });
        }

        for (const [at, cues] of heard) {
            clock.advanceTo(at);
            expect(played, `at ${at} ms`).toEqual(cues);
        }
    });

    it.each<{
        readonly case: string;
        readonly landing: DiscardLanding;
        readonly gapMs: number;
        readonly stallUntil: number;
        readonly heard: { readonly clacks: number; readonly ticks: number };
    }>([
        {
            case: "flying discards handled at once",
            gapMs: 0,
            heard: { clacks: 1, ticks: 1 },
            landing: { kind: "flight" },
            stallUntil: 0,
        },
        {
            case: "motionless discards handled at once",
            gapMs: 0,
            heard: { clacks: 1, ticks: 1 },
            landing: { kind: "motionless" },
            stallUntil: 0,
        },
        {
            case: "flying discards just inside the window",
            gapMs: TILE_SOUND_MERGE_MS - 1,
            heard: { clacks: 1, ticks: 1 },
            landing: { kind: "flight" },
            stallUntil: 0,
        },
        {
            case: "flying discards a window apart",
            gapMs: TILE_SOUND_MERGE_MS,
            heard: { clacks: 2, ticks: 2 },
            landing: { kind: "flight" },
            stallUntil: 0,
        },
        {
            case: "two landings a page stall releases together",
            gapMs: 100,
            heard: { clacks: 1, ticks: 2 },
            landing: { kind: "flight" },
            stallUntil: 100 + LANDING + 50,
        },
    ])(
        "hears $heard.clacks clack(s) and $heard.ticks tick(s) for $case",
        ({ gapMs, heard, landing, stallUntil }) => {
            const { clock, clacks, played } = setupPlayback();

            clacks.play(["discard", "draw"], landing);
            clock.advanceTo(gapMs);
            clacks.play(["discard", "draw"], landing);
            clock.advanceTo(stallUntil);
            for (let at = Math.max(gapMs, stallUntil); at <= 2000; at += 1) {
                clock.advanceTo(at);
            }

            expect({
                clacks: played.filter((cue) => cue === "discard").length,
                ticks: played.filter((cue) => cue === "draw").length,
            }).toEqual(heard);
        },
    );
});
