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
    button(host, '.settings-tabs__tab[data-tab="board"]').click();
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
        expect(host.querySelector(".board-overlay .seating")).not.toBeNull();

        pressKey(rootOf(host), "ArrowRight");
        const overlay = host.querySelector<HTMLElement>(".board-overlay");

        expect(overlay?.classList.contains("board-overlay--held")).toBe(true);
        expect(overlay?.style.getPropertyValue("--overlay-hold-ms")).toBe("1500ms");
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

        expect(await pressCopy(host)).toBe(false);

        pressKey(rootOf(host), "ArrowRight");
        pressKey(rootOf(host), "ArrowDown");
        expect(await pressCopy(host)).toBe(true);

        await pressCopy(host, { code: "KeyC", metaKey: true });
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
        for (const selector of [".game-menu__toggle", '.settings-tabs__tab[data-tab="board"]']) {
            expect(pointerPress(button(host, selector)), selector).toBe(true);
        }
        expect(document.activeElement).toBe(rootOf(host));
        expect(position(host)).toBe("East 1 Step 3 of 28");
        expect(menuOpen(host)).toBe(true);

        pressKey(rootOf(host), "Escape");
        expect(menuOpen(host)).toBe(false);

        button(host, ".game-menu__toggle").click();
        button(host, '[data-setting="sound"] [role="switch"]').focus();
        expect(mouseDown(button(host, '.settings-tabs__tab[data-tab="game"]'))).toBe(true);
        expect(document.activeElement).toBe(rootOf(host));

        pressKey(rootOf(host), "ArrowRight");
        expect(position(host)).toBe("East 1 Step 4 of 28");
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

        for (const key of ["ArrowRight", "End", " ", "n"]) {
            expect(pressKey(field, key), key).toBe(false);
        }
        expect(position(host)).toBe("East 1 Step 1 of 28");
        expect(playing(host)).toBe(false);

        button(host, '[data-setting="tablePattern"] [data-pattern="flowers"]').click();
        expect(
            element(host, '[data-setting="tablePattern"] [aria-pressed="true"]').getAttribute(
                "data-pattern",
            ),
        ).toBe("flowers");
        expect(element(host, ".board-image__url")).toBe(field);
        expect(field.value).toBe("https://example.com/dra");
    });

    it("leaves Space to a focused button, which activates itself, and takes it as autoplay's switch elsewhere", async () => {
        const { host } = await mountLoadedReplay();
        const view = button(host, ".replay-controls__option--view");
        view.focus();

        pressKey(view, " ", SPACE);
        expect(position(host)).toBe("East 1 Step 1 of 28");
        expect(playing(host)).toBe(false);

        pressKey(rootOf(host), " ", SPACE);
        expect(playing(host)).toBe(true);
    });

    it("takes a held Enter on Next as a held step, pausing at each page of a double ron's result", async () => {
        const { host } = await mountLoadedReplay("double_ron", "?round=0&step=9");
        const next = button(host, ".replay-controls__move--next");
        next.focus();

        for (const repeat of [false, true, true]) {
            expect(pressKey(next, "Enter", { repeat })).toBe(true);
        }
        expect(position(host)).toBe("East 1 Step 11 of 11");
        expect(textOf(host, ".round-end-result__winner")).toBe("Alice");

        pressKey(next, "Enter");
        expect(textOf(host, ".round-end-result__winner")).toBe("Charlie");
    });

    it("steps once for Space on a focused step button and once for an assistive technology's click", async () => {
        const { host } = await mountLoadedReplay();
        const next = button(host, ".replay-controls__move--next");
        next.focus();

        expect(pressKey(next, " ", SPACE)).toBe(true);
        expect(releaseKey(next, " ", SPACE)).toBe(true);
        expect(position(host)).toBe("East 1 Step 2 of 28");
        expect(playing(host)).toBe(false);

        click(next, 0);
        expect(position(host)).toBe("East 1 Step 3 of 28");
    });
});
