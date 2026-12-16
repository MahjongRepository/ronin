import { afterEach, describe, expect, it, vi } from "vitest";

import { type ManualClock } from "#tests/fixtures/clock";
import { resetPageLanguage } from "#tests/fixtures/language";
import {
    button,
    click,
    drawnLinks,
    element,
    mountLoadedReplay,
    mounts,
    playing,
    pointer,
    position,
    pressKey,
    runTimers,
    textOf,
    wheel,
} from "#tests/fixtures/replay-view";
import { HOLD_DELAY_MS, HOLD_REPEAT_MS } from "@/entities/replay";

/** Run each action in turn and return the position shown after each. */
function positionsAfter(
    host: HTMLElement,
    actions: readonly (() => void)[],
): (string | undefined)[] {
    return actions.map((action) => {
        action();
        return position(host);
    });
}

/** Give `target` the layout of a box that scrolls: `scroll` pixels of content in `client` pixels shown. */
function overflow(
    target: HTMLElement,
    { client, scroll }: { client: number; scroll: number },
): void {
    target.style.overflowY = "auto";
    Object.defineProperty(target, "scrollHeight", { value: scroll });
    Object.defineProperty(target, "clientHeight", { value: client });
}

afterEach(() => {
    vi.restoreAllMocks();
    resetPageLanguage();
    for (const mounted of mounts.splice(0)) {
        mounted.dispose();
    }
    document.body.innerHTML = "";
});

describe("mountReplayView - autoplay", () => {
    it("goes on at its pace after the wall clock steps back an hour", async () => {
        const { clock, host } = await mountLoadedReplay();
        button(host, ".replay-controls__play").click();
        const firstDue = clock.lastTimer().at;
        clock.stepWall(-3_600_000);

        expect(
            positionsAfter(host, [
                () => clock.advanceTo(firstDue),
                () => clock.advanceTo(firstDue + 20_000),
            ]),
        ).toEqual(["East 1 Step 2 of 28", "East 1 Step 3 of 28"]);
    });

    it.each([
        ["elapsed time ran through it", (clock: ManualClock) => clock.advanceTo(60_000)],
        [
            "elapsed time paused, as a forward wall step looks",
            (clock: ManualClock) => clock.stepWall(60_000),
        ],
    ])(
        "moves one step on waking from a sleep, then goes on at its pace (%s)",
        async (_sleep, sleep) => {
            const { clock, host } = await mountLoadedReplay();
            button(host, ".replay-controls__play").click();
            const firstDue = clock.lastTimer().at;

            expect(
                positionsAfter(host, [
                    () => {
                        sleep(clock);
                        clock.advanceTo(Math.max(clock.elapsedNow(), firstDue));
                    },
                    () => clock.advanceTo(clock.elapsedNow() + 20_000),
                ]),
            ).toEqual(["East 1 Step 2 of 28", "East 1 Step 3 of 28"]);
        },
    );

    it("stops when the page hides, and cancels its timer on dispose", async () => {
        const { clock, dispose, hidePage, host } = await mountLoadedReplay();
        button(host, ".replay-controls__play").click();
        hidePage();
        runTimers(clock);
        const hidden = [playing(host), position(host)];

        button(host, ".replay-controls__play").click();
        dispose();

        expect(hidden).toEqual([false, "East 1 Step 1 of 28"]);
        expect(clock.timers.filter((timer) => !timer.cancelled)).toEqual([]);
    });

    it("says the replay cannot be shown when the address it writes as the page hides throws, autoplay stopped", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { clock, failWrites, hidePage, host } = await mountLoadedReplay(
            "riichi",
            "?round=0&step=2",
        );
        button(host, ".replay-controls__play").click();
        clock.advanceTo(clock.lastTimer().at);
        failWrites();

        hidePage();

        expect(textOf(host, ".replay-state__title")).toBe("This replay cannot be shown");
        expect(logged).toHaveBeenCalledOnce();
        expect(clock.timers.filter((timer) => !timer.cancelled)).toEqual([]);
    });

    it("shows a bare notice with the ways back when even the cannot-be-shown screen throws, its timers stopped", async () => {
        const { links, reads } = drawnLinks();
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { clock, hidePage, host } = await mountLoadedReplay("riichi", "?round=0&step=0", {
            links,
        });
        button(host, ".replay-controls__play").click();
        reads.throwing = 2;

        clock.advanceTo(clock.lastTimer().at);
        hidePage();

        expect([
            textOf(host, ".replay-state--broken"),
            [...host.querySelectorAll(".replay-state__links a")].map((link) =>
                link.getAttribute("href"),
            ),
        ]).toEqual(["The replay page ran into an error. Game history Lobby", ["/games", "/"]]);
        expect(logged).toHaveBeenLastCalledWith(
            "The failed replay page could not be drawn:",
            expect.any(Error),
        );
        expect(clock.timers.filter((timer) => !timer.cancelled)).toEqual([]);
    });
});

describe("mountReplayView - wheel and hold", () => {
    it("leaves the wheel and the round keys to a round's result scrolling in its panel", async () => {
        const { host } = await mountLoadedReplay("double_ron", "?round=0&step=10");
        const shownYaku =
            '.round-end-result__layer[aria-hidden="false"] .round-end-result__yaku-scroll';
        overflow(element(host, shownYaku), { client: 60, scroll: 200 });
        const yaku = element(host, `${shownYaku} li`);
        const inYaku = [
            wheel(yaku, 100),
            ...["PageDown", "ArrowDown", "Home", "End"].map((key) => pressKey(yaku, key)),
        ];
        overflow(element(host, ".board-overlay__panel"), { client: 300, scroll: 600 });
        const next = button(host, ".round-end-result__next");

        const inPanel = [wheel(element(host, ".round-end-result"), -100), pressKey(next, "Home")];

        expect([inYaku, inPanel]).toEqual([
            [false, false, false, false, false],
            [false, false],
        ]);
        expect(position(host)).toBe("East 1 Step 11 of 11");
    });

    it("steps once for a trackpad's small ticks until they add up, drawing nothing until then", async () => {
        const { links, reads } = drawnLinks();
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=0", { links });
        const board = element(host, ".game-board");
        reads.count = 0;

        const taken = [wheel(board, 12), wheel(board, 12)];
        const before = [position(host), reads.count];
        wheel(board, 12);

        expect([taken, before]).toEqual([
            [true, true],
            ["East 1 Step 1 of 28", 0],
        ]);
        expect([position(host), reads.count]).toEqual(["East 1 Step 2 of 28", 1]);
    });

    it("repeats a held step button on its timer, dropping the click its press ends in", async () => {
        const { clock, host } = await mountLoadedReplay("double_ron_on_honba", "?round=0&step=136");
        const next = button(host, ".replay-controls__move--next");

        next.dispatchEvent(pointer("pointerdown"));
        next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

        expect(
            positionsAfter(
                host,
                [HOLD_DELAY_MS - 1, HOLD_DELAY_MS].map((at) => () => clock.advanceTo(at)),
            ),
        ).toEqual(["East 1 Step 138 of 141", "East 1 Step 139 of 141"]);
    });

    it("ends a hold when the press ends, dropping only the click that press ends in", async () => {
        const { clock, host } = await mountLoadedReplay();
        const next = button(host, ".replay-controls__move--next");
        const capture = vi.spyOn(next, "setPointerCapture");

        const shown = positionsAfter(host, [
            () => {
                next.dispatchEvent(pointer("pointerdown"));
                next.dispatchEvent(pointer("pointerup"));
                click(next, 1);
                clock.advanceTo(10_000);
            },
            () => click(next, 0),
        ]);

        expect(shown).toEqual(["East 1 Step 2 of 28", "East 1 Step 3 of 28"]);
        expect(capture).not.toHaveBeenCalled();
    });

    it("pauses a hold while the pointer is off the button and goes on when it comes back still pressed", async () => {
        const { clock, host } = await mountLoadedReplay();
        const next = button(host, ".replay-controls__move--next");
        vi.spyOn(next, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 40, 40));

        next.dispatchEvent(pointer("pointerdown"));

        expect(
            positionsAfter(
                host,
                (
                    [
                        [{ clientX: 200 }, 5000],
                        [{ clientX: 20 }, 5000 + HOLD_REPEAT_MS],
                        [{ buttons: 0, clientX: 20 }, 10_000],
                    ] satisfies [PointerEventInit, number][]
                ).map(([init, at]) => () => {
                    next.dispatchEvent(pointer("pointermove", { clientY: 20, ...init }));
                    clock.advanceTo(at);
                }),
            ),
        ).toEqual(["East 1 Step 2 of 28", "East 1 Step 3 of 28", "East 1 Step 3 of 28"]);
    });
});
