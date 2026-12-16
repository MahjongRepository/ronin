import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { resetPageLanguage } from "#tests/fixtures/language";
import {
    button,
    click,
    element,
    mountLoadedReplay,
    mounts,
    playing,
    position,
    pressKey,
    rootOf,
    settle,
    textOf,
    wheel,
} from "#tests/fixtures/replay-view";

/** Press `init`'s copy key on the root, let the clipboard answer and say whether the page prevented its default. */
async function pressCopy(host: HTMLElement, init: KeyboardEventInit = COPY): Promise<boolean> {
    const prevented = pressKey(rootOf(host), "c", init);
    await settle();
    return prevented;
}

/** Release `key` on `target` and say whether the page prevented its default. */
function releaseKey(target: EventTarget, key: string, init: KeyboardEventInit = {}): boolean {
    return !target.dispatchEvent(
        new KeyboardEvent("keyup", { bubbles: true, cancelable: true, key, ...init }),
    );
}

/** A primary mouse button's press on `target`, before its click: whether the page kept the focus where it was. */
function mouseDown(target: EventTarget): boolean {
    return !target.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true }),
    );
}

function menuOpen(host: HTMLElement): boolean {
    return host.querySelector(".game-menu__panel") !== null;
}

/** A mouse's press and click on `control`: whether the press kept the focus where it was. */
function pointerPress(control: HTMLButtonElement): boolean {
    const kept = mouseDown(control);
    control.click();
    return kept;
}

const SPACE: KeyboardEventInit = { code: "Space" };
const COPY: KeyboardEventInit = { code: "KeyC", ctrlKey: true };

function openTableImageField(host: HTMLElement): HTMLInputElement {
    button(host, ".game-menu__toggle").click();
    button(host, '.game-menu__tab[data-tab="board"]').click();
    const field = element(host, ".board-image__url");
    if (!(field instanceof HTMLInputElement)) {
        throw new Error("no table image field");
    }
    field.focus();
    return field;
}

afterEach(() => {
    vi.restoreAllMocks();
    resetPageLanguage();
    for (const mounted of mounts.splice(0)) {
        mounted.dispose();
    }
    document.body.innerHTML = "";
});

describe("mountReplayView - moving", () => {
    it("holds a result a step from the opening seating reaches, as one reached from the board", async () => {
        const { host } = await mountLoadedReplay("double_ron", "?round=0&step=9", {
            soundOn: true,
        });
        const seating = host.querySelector(".board-overlay .seating") !== null;

        pressKey(rootOf(host), "ArrowRight");
        const overlay = host.querySelector<HTMLElement>(".board-overlay");

        expect([
            seating,
            overlay?.classList.contains("board-overlay--held"),
            overlay?.style.getPropertyValue("--overlay-hold-ms"),
        ]).toEqual([true, true, "1500ms"]);
    });

    it("leaves the wheel to the status's place and to where no step goes", async () => {
        const { host } = await mountLoadedReplay();

        expect(wheel(element(host, ".replay-status"), 100)).toBe(false);
        expect(wheel(element(host, ".game-board"), -100)).toBe(false);
        expect(position(host)).toBe("East 1 Step 1 of 28");

        button(host, ".replay-controls__move--next").click();
        button(host, ".replay-controls__option--tools").click();
        expect(wheel(element(host, ".replay-tools"), 100)).toBe(false);
        expect(position(host)).toBe("East 1 Step 2 of 28");
    });

    it("takes the arrow keys only inside its own root, so of two mounts only the targeted one moves", async () => {
        const first = await mountLoadedReplay();
        const second = await mountLoadedReplay();

        pressKey(rootOf(second.host), "ArrowRight");
        pressKey(document.body, "ArrowRight");

        expect([position(first.host), position(second.host)]).toEqual([
            "East 1 Step 1 of 28",
            "East 1 Step 2 of 28",
        ]);
    });
});

describe("mountReplayView - keys", () => {
    it("copies the bottom seat's closed hand on Ctrl+C and Cmd+C, its draw last, and none under the seating", async () => {
        const { copied, host } = await mountLoadedReplay();

        const underSeating = await pressCopy(host);
        pressKey(rootOf(host), "ArrowRight");
        pressKey(rootOf(host), "ArrowDown");
        const prevented = await pressCopy(host);
        await pressCopy(host, { code: "KeyC", metaKey: true });

        expect([underSeating, prevented]).toEqual([false, true]);
        expect(copied).toEqual(["1308m268p168s234z2m", "1308m268p168s234z2m"]);
    });

    it("leaves Ctrl+C to selected text", async () => {
        const { copied, host } = await mountLoadedReplay("riichi", "?round=0&step=2");

        document.getSelection()?.selectAllChildren(element(host, ".replay-status"));
        onTestFinished(() => document.getSelection()?.removeAllRanges());

        expect(await pressCopy(host)).toBe(false);
        expect(copied).toEqual([]);
    });

    it("says when the browser refuses the copy, its cause on the console", async () => {
        const { host, refuseCopies } = await mountLoadedReplay("riichi", "?round=0&step=2");
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        refuseCopies();
        await pressCopy(host);

        expect(textOf(host, ".replay-status__copy--failed")).toBe("Could not copy the hand");
        expect(logged).toHaveBeenCalledOnce();
    });

    it("leaves the keys on the page while the settings menu is open: a press in it takes no focus, Escape from the page closes it, and an arrow steps", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=2");
        const pressed = [".game-menu__toggle", '.game-menu__tab[data-tab="board"]'].map(
            (selector) => pointerPress(button(host, selector)),
        );
        const held = [document.activeElement === rootOf(host), position(host), menuOpen(host)];
        pressKey(rootOf(host), "Escape");
        const closed = menuOpen(host);
        button(host, ".game-menu__toggle").click();
        button(host, ".game-menu__sound").focus();
        const returned = [
            mouseDown(button(host, '.game-menu__tab[data-tab="game"]')),
            document.activeElement === rootOf(host),
        ];
        pressKey(rootOf(host), "ArrowRight");

        expect([pressed, held, closed, returned, position(host)]).toEqual([
            [true, true],
            [true, "East 1 Step 3 of 28", true],
            false,
            [true, true],
            "East 1 Step 4 of 28",
        ]);
    });

    it("ignores keys typed into a field or held with a modifier", async () => {
        const { host } = await mountLoadedReplay();
        const input = document.createElement("input");
        rootOf(host).append(input);

        pressKey(input, "ArrowRight");
        pressKey(rootOf(host), "ArrowRight", { ctrlKey: true });
        pressKey(rootOf(host), "End", { metaKey: true });

        expect(position(host)).toBe("East 1 Step 1 of 28");
    });

    it("leaves the keys typed into the board settings' image address to the field, keeping the draft through a redraw", async () => {
        onTestFinished(() => {
            document.documentElement.removeAttribute("data-table-pattern");
            localStorage.removeItem("ronin.v2.table-pattern");
        });
        const { host } = await mountLoadedReplay();
        const field = openTableImageField(host);
        field.value = "https://example.com/dra";

        const prevented = ["ArrowRight", "End", " ", "n"].map((key) => pressKey(field, key));
        button(host, '.board-pattern [data-pattern="flowers"]').click();

        expect([prevented, position(host), playing(host)]).toEqual([
            [false, false, false, false],
            "East 1 Step 1 of 28",
            false,
        ]);
        expect([
            element(host, '.board-pattern [aria-pressed="true"]').getAttribute("data-pattern"),
            element(host, ".board-image__url") === field,
            field.value,
        ]).toEqual(["flowers", true, "https://example.com/dra"]);
    });

    it("leaves Space to a focused button, which activates itself, and takes it as autoplay's switch elsewhere", async () => {
        const { host } = await mountLoadedReplay();
        const view = button(host, ".replay-controls__option--view");
        view.focus();

        pressKey(view, " ", SPACE);
        const onButton = [position(host), playing(host)];
        pressKey(rootOf(host), " ", SPACE);

        expect(onButton).toEqual(["East 1 Step 1 of 28", false]);
        expect(playing(host)).toBe(true);
    });

    it("takes a held Enter on Next as a held step, pausing at each page of a double ron's result", async () => {
        const { host } = await mountLoadedReplay("double_ron", "?round=0&step=9");
        const next = button(host, ".replay-controls__move--next");
        next.focus();

        const prevented = [false, true, true].map((repeat) => pressKey(next, "Enter", { repeat }));
        const held = [position(host), textOf(host, ".round-end-result__winner")];
        pressKey(next, "Enter");

        expect(prevented).toEqual([true, true, true]);
        expect(held).toEqual(["East 1 Step 11 of 11", "Alice"]);
        expect(textOf(host, ".round-end-result__winner")).toBe("Charlie");
    });

    it("steps once for Space on a focused step button and once for an assistive technology's click", async () => {
        const { host } = await mountLoadedReplay();
        const next = button(host, ".replay-controls__move--next");
        next.focus();

        const prevented = [pressKey(next, " ", SPACE), releaseKey(next, " ", SPACE)];
        const afterSpace = [position(host), playing(host)];
        click(next, 0);

        expect(prevented).toEqual([true, true]);
        expect(afterSpace).toEqual(["East 1 Step 2 of 28", false]);
        expect(position(host)).toBe("East 1 Step 3 of 28");
    });
});
