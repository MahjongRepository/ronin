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
    rootOf,
    runTimers,
    textOf,
    wheel,
} from "#tests/fixtures/replay-view";
import { HOLD_DELAY_MS, HOLD_REPEAT_MS } from "@/entities/replay";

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

/** Press the board at `from` and click it at `to`, by their selectors and `clientX`, its felt from 100 to 700 across. */
function dragBoard(
    host: HTMLElement,
    from: readonly [string, number],
    to: readonly [string, number],
): void {
    const board = element(host, ".game-board");
    board.style.setProperty("--geo-felt-left", "100px");
    board.style.setProperty("--geo-felt-right", "700px");
    const press = { bubbles: true, button: 0, clientX: from[1], isPrimary: true };
    element(host, from[0]).dispatchEvent(new PointerEvent("pointerdown", press));
    element(host, to[0]).dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: to[1] }));
}

function clickBoard(host: HTMLElement, selector: string, clientX = 400): void {
    dragBoard(host, [selector, clientX], [selector, clientX]);
}

describe("mountReplayView - clicks on the table", () => {
    it("steps on from the felt and the tiles on it, never from a rail, the own hand, the centre or a plate", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=2");

        for (const selector of [
            ".board-local .hand .tile",
            ".board-center",
            ".nameplate--bottom",
        ]) {
            clickBoard(host, selector);
        }
        clickBoard(host, ".board-table", 50);
        expect(position(host)).toBe("East 1 Step 3 of 28");

        clickBoard(host, ".board-table");
        clickBoard(host, ".board-river .tile");
        expect(position(host)).toBe("East 1 Step 5 of 28");
    });

    it("takes no drag for a click, neither across the felt nor off a control onto it", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=2");

        dragBoard(host, [".board-table", 200], [".board-table", 400]);
        dragBoard(host, [".replay-controls__play", 400], [".board-table", 400]);

        expect(position(host)).toBe("East 1 Step 3 of 28");
    });

    it("only closes what is open beside the click", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=2");

        for (const option of ["rounds", "tools"]) {
            button(host, `.replay-controls__option--${option}`).click();
            clickBoard(host, ".board-table");
            expect(host.querySelector(".round-list, .replay-tools"), option).toBeNull();
        }
        button(host, "button.board-dora__tiles").click();
        clickBoard(host, ".board-table");
        expect(host.querySelector(".replay-wall")).toBeNull();

        expect(position(host)).toBe("East 1 Step 3 of 28");
    });

    it("stops at a result, whose buttons drop only a repeat of the same click, never a press elsewhere or by keyboard", async () => {
        const { clock, host } = await mountLoadedReplay("double_ron_on_honba", "?round=2&step=125");
        clickBoard(host, ".board-table");
        const result = position(host);
        clickBoard(host, ".board-table");
        clickBoard(host, ".round-end-result__next");
        expect(host.querySelector(".round-end-result__confirm")).toBeNull();

        clickBoard(host, ".round-end-result__next", 600);
        clickBoard(host, ".round-end-result__confirm", 600);
        expect(host.querySelector(".round-end-result__confirm")).not.toBeNull();
        expect(position(host)).toBe(result);

        button(host, ".round-end-result__confirm").click();
        expect(position(host)).toMatch(/Step 1 of/);
        expect(document.activeElement).toBe(rootOf(host));

        clock.advanceTo(clock.elapsedNow() + 10_000);
        clickBoard(host, ".board-table", 600);
        expect(position(host)).toMatch(/Step 2 of/);
    });
});

describe("mountReplayView - autoplay", () => {
    it("goes on at its pace after the wall clock steps back an hour", async () => {
        const { clock, host } = await mountLoadedReplay();
        button(host, ".replay-controls__play").click();
        const firstDue = clock.lastTimer().at;
        clock.stepWall(-3_600_000);

        clock.advanceTo(firstDue);
        expect(position(host)).toBe("East 1 Step 2 of 28");

        clock.advanceTo(firstDue + 20_000);
        expect(position(host)).toBe("East 1 Step 3 of 28");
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

            sleep(clock);
            clock.advanceTo(Math.max(clock.elapsedNow(), firstDue));
            expect(position(host)).toBe("East 1 Step 2 of 28");

            clock.advanceTo(clock.elapsedNow() + 20_000);
            expect(position(host)).toBe("East 1 Step 3 of 28");
        },
    );

    it("stops when the page hides, and cancels its timer on dispose", async () => {
        const { clock, dispose, hidePage, host } = await mountLoadedReplay();
        button(host, ".replay-controls__play").click();
        hidePage();
        runTimers(clock);
        expect(playing(host)).toBe(false);
        expect(position(host)).toBe("East 1 Step 1 of 28");

        button(host, ".replay-controls__play").click();
        dispose();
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

        expect(textOf(host, ".replay-state--broken")).toBe(
            "The replay page ran into an error. Game history Lobby",
        );
        expect(
            [...host.querySelectorAll(".replay-state__links a")].map((link) =>
                link.getAttribute("href"),
            ),
        ).toEqual(["/games", "/"]);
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
        expect(wheel(yaku, 100)).toBe(false);
        for (const key of ["PageDown", "ArrowDown", "Home", "End"]) {
            expect(pressKey(yaku, key), key).toBe(false);
        }

        overflow(element(host, ".board-overlay__panel"), { client: 300, scroll: 600 });
        expect(wheel(element(host, ".round-end-result"), -100)).toBe(false);
        expect(pressKey(button(host, ".round-end-result__next"), "Home")).toBe(false);
        expect(position(host)).toBe("East 1 Step 11 of 11");
    });

    it("steps once for a trackpad's small ticks until they add up, drawing nothing until then", async () => {
        const { links, reads } = drawnLinks();
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=0", { links });
        const board = element(host, ".game-board");
        reads.count = 0;

        expect(wheel(board, 12)).toBe(true);
        expect(wheel(board, 12)).toBe(true);
        expect(position(host)).toBe("East 1 Step 1 of 28");
        expect(reads.count).toBe(0);

        wheel(board, 12);
        expect(position(host)).toBe("East 1 Step 2 of 28");
        expect(reads.count).toBe(1);
    });

    it("repeats a held step button on its timer, dropping the click its press ends in", async () => {
        const { clock, host } = await mountLoadedReplay("double_ron_on_honba", "?round=0&step=136");
        const next = button(host, ".replay-controls__move--next");

        next.dispatchEvent(pointer("pointerdown"));
        next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

        clock.advanceTo(HOLD_DELAY_MS - 1);
        expect(position(host)).toBe("East 1 Step 138 of 141");

        clock.advanceTo(HOLD_DELAY_MS);
        expect(position(host)).toBe("East 1 Step 139 of 141");
    });

    it("ends a hold when the press ends, dropping only the click that press ends in", async () => {
        const { clock, host } = await mountLoadedReplay();
        const next = button(host, ".replay-controls__move--next");
        const capture = vi.spyOn(next, "setPointerCapture");

        next.dispatchEvent(pointer("pointerdown"));
        next.dispatchEvent(pointer("pointerup"));
        click(next, 1);
        clock.advanceTo(10_000);
        expect(position(host)).toBe("East 1 Step 2 of 28");

        click(next, 0);
        expect(position(host)).toBe("East 1 Step 3 of 28");
        expect(capture).not.toHaveBeenCalled();
    });

    it("pauses a hold while the pointer is off the button and goes on when it comes back still pressed", async () => {
        const { clock, host } = await mountLoadedReplay();
        const next = button(host, ".replay-controls__move--next");
        vi.spyOn(next, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 40, 40));

        next.dispatchEvent(pointer("pointerdown"));

        next.dispatchEvent(pointer("pointermove", { clientX: 200, clientY: 20 }));
        clock.advanceTo(5000);
        expect(position(host)).toBe("East 1 Step 2 of 28");

        next.dispatchEvent(pointer("pointermove", { clientX: 20, clientY: 20 }));
        clock.advanceTo(5000 + HOLD_REPEAT_MS);
        expect(position(host)).toBe("East 1 Step 3 of 28");

        next.dispatchEvent(pointer("pointermove", { buttons: 0, clientX: 20, clientY: 20 }));
        clock.advanceTo(10_000);
        expect(position(host)).toBe("East 1 Step 3 of 28");
    });
});
