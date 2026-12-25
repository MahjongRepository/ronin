import { describe, expect, it } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { watchPage } from "@/shared/lib";

function watched(): {
    clock: ManualClock;
    heard: string[];
    show: (shown: boolean) => void;
    stop: () => void;
} {
    const clock = new ManualClock();
    const heard: string[] = [];
    const visibility = { changed: () => {}, hidden: false };
    const stop = watchPage(
        {
            clock: steadyClockOn(clock),
            elapsedNow: clock.elapsedNow,
            hidden: () => visibility.hidden,
            onOnline: () => () => {},
            onVisibilityChange: (listener) => {
                visibility.changed = listener;
                return () => {
                    visibility.changed = () => {};
                };
            },
        },
        {
            onFreeze: (durationMs, endedAt) => heard.push(`froze ${durationMs} until ${endedAt}`),
            onHidden: () => heard.push("hidden"),
            onOnline: () => heard.push("online"),
            onShown: () => heard.push("shown"),
        },
    );
    function show(shown: boolean): void {
        visibility.hidden = !shown;
        visibility.changed();
    }
    return { clock, heard, show, stop };
}

function run(clock: ManualClock, ms: number): void {
    const until = clock.elapsedNow() + ms;
    while (clock.elapsedNow() < until) {
        clock.advanceTo(clock.elapsedNow() + 100);
    }
}

describe("watchPage", () => {
    it("reports a page stuck in view for as long as its timer came late, and no small delay", () => {
        const { clock, heard } = watched();
        run(clock, 2000);
        clock.advanceTo(3000);
        run(clock, 1000);
        expect(heard).toEqual([]);

        clock.advanceTo(8500);
        run(clock, 1000);

        expect(heard).toEqual(["froze 4000 until 8500"]);
    });

    it("takes a late timer of a page that was out of view for no freeze, even when it runs before the page hears of it", () => {
        const { clock, heard, show } = watched();
        run(clock, 1000);
        show(false);
        clock.advanceTo(20_000);
        show(true);
        run(clock, 1000);
        expect(heard).toEqual(["hidden", "shown"]);

        clock.advanceTo(40_000);
        show(false);
        show(true);
        run(clock, 1000);
        expect(heard).toEqual(["hidden", "shown", "hidden", "shown"]);
    });

    it.each([
        ["paused", (clock: ManualClock) => clock.stepWall(20_000)],
        ["ran through it", (clock: ManualClock) => clock.advanceTo(120_000)],
    ])(
        "takes a device's sleep for a return of the page, never a freeze (elapsed time %s)",
        (_elapsed, sleep) => {
            const { clock, heard } = watched();
            run(clock, 1000);

            sleep(clock);
            run(clock, 2000);

            expect(heard).toEqual(["shown"]);
        },
    );
});
