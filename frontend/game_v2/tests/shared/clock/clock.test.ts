import { describe, expect, it } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";

const HOUR_MS = 3_600_000;

describe("createSteadyClock", () => {
    it("runs on at the elapsed rate after the wall clock steps back, never running back itself", () => {
        const manual = new ManualClock();
        const clock = steadyClockOn(manual);
        manual.advanceTo(5000);
        expect(clock.now()).toBe(5000);

        manual.stepWall(-HOUR_MS);
        manual.advanceTo(5500);
        expect(clock.now()).toBe(5500);

        manual.advanceTo(6000);
        expect(clock.now()).toBe(6000);
    });

    it("counts a sleep as time that passed, whether elapsed time ran through it or paused", () => {
        const ranThrough = new ManualClock();
        const ranClock = steadyClockOn(ranThrough);
        const paused = new ManualClock();
        const pausedClock = steadyClockOn(paused);

        ranThrough.advanceTo(HOUR_MS);
        paused.stepWall(HOUR_MS);

        expect([ranClock.now(), pausedClock.now()]).toEqual([HOUR_MS, HOUR_MS]);
    });

    it("takes a forward step that sets the wall right after a back step as no time passing", () => {
        const manual = new ManualClock();
        const clock = steadyClockOn(manual);
        manual.stepWall(-HOUR_MS);
        manual.advanceTo(1000);
        expect(clock.now()).toBe(1000);

        manual.stepWall(HOUR_MS);
        manual.advanceTo(2000);
        expect(clock.now()).toBe(2000);
    });

    it("counts a sleep long after a back step that was never undone as time that passed", () => {
        const manual = new ManualClock();
        const clock = steadyClockOn(manual);
        manual.stepWall(-20 * 60_000);
        expect(clock.now()).toBe(0);

        manual.advanceTo(15 * 60_000);
        expect(clock.now()).toBe(15 * 60_000);

        manual.stepWall(15 * 60_000);
        expect(clock.now()).toBe(30 * 60_000);
    });

    it("follows the wall within its tolerance, holding still while it falls behind", () => {
        const manual = new ManualClock();
        const clock = steadyClockOn(manual);
        manual.advanceTo(1000);
        expect(clock.now()).toBe(1000);

        manual.stepWall(-400);
        expect(clock.now()).toBe(1000);

        manual.advanceTo(2000);
        expect(clock.now()).toBe(1600);
    });
});
