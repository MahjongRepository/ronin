import { createHash } from "node:crypto";

import { afterEach, assert, describe, expect, it, onTestFinished, vi } from "vitest";

import { resetPageLanguage } from "#tests/fixtures/language";
import { encodeReplayRecords } from "#tests/fixtures/replay-records";
import {
    LINKS,
    button,
    click,
    element,
    mountLoadedReplay,
    mountReplay,
    mounts,
    pointer,
    position,
    pressKey,
    rootOf,
    settle,
    textOf,
    wheel,
} from "#tests/fixtures/replay-view";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { sanmaReplayBytes } from "#tests/fixtures/sanma";
import { AUTO_WIN_SETTING_KEY, INPUT_SETTING_KEY, STICKER_SETTING_KEY } from "@/entities/client";
import { DEFAULT_REPLAY_PREFS, HOLD_DELAY_MS } from "@/entities/replay";
import { DISCARD_LANDING_MS, readReplayFile } from "@/entities/table";
import { REPLAY_VERSION, WIRE_KEY } from "@/shared/protocol";
import { REPLAY_URL_WRITE_INTERVAL_MS } from "@/views/replay";

function storedSetting(key: string): unknown {
    return JSON.parse(localStorage.getItem(key) ?? "null");
}

/** Press `key` on the focused element and return the element focused after it. */
function pressOnFocus(host: HTMLElement, key: string): Element | null {
    pressKey(document.activeElement ?? host, key);
    return document.activeElement;
}

/** A seat's hand on the board as its tile count and how many of them are backs. */
function handTiles(host: HTMLElement, seat: string): { tiles: number; backs: number } {
    return {
        backs: host.querySelectorAll(`.board-area--${seat}-hand .tile-back`).length,
        tiles: host.querySelectorAll(`.board-area--${seat}-hand .tile`).length,
    };
}

afterEach(() => {
    vi.restoreAllMocks();
    resetPageLanguage();
    for (const mounted of mounts.splice(0)) {
        mounted.dispose();
    }
    document.body.innerHTML = "";
});

describe("mountReplayView - view", () => {
    it("draws the seat whose plate or centre score is pressed at the bottom and writes it into the address, a tap elsewhere on the centre toggling the differences where nothing hovers", async () => {
        const { clock, host, written } = await mountLoadedReplay("double_ron", "?round=0&step=10");
        const right = textOf(host, ".nameplate--right .nameplate__name");
        const centre = element(host, ".board-center");
        element(host, ".board-center__round").click();
        const diffsByMouse = centre.hasAttribute("data-diffs");
        const touch = matchMedia("(hover: none)");
        vi.spyOn(touch, "matches", "get").mockReturnValue(true);
        vi.spyOn(window, "matchMedia").mockReturnValue(touch);

        button(host, ".nameplate--right").click();
        const afterPlate = textOf(host, ".nameplate--bottom .nameplate__name");
        host.querySelector<HTMLElement>(
            ".board-center__seat--top .board-center__score-line",
        )?.click();
        clock.advanceTo(REPLAY_URL_WRITE_INTERVAL_MS);
        const diffsAfterScore = centre.hasAttribute("data-diffs");
        element(host, ".board-center__round").click();
        const diffsAfterTap = centre.hasAttribute("data-diffs");
        element(host, ".board-center__round").click();

        expect(afterPlate).toBe(right);
        expect(written.at(-1)).toBe("?round=0&step=10&seat=3");
        expect(diffsByMouse).toBe(false);
        expect(diffsAfterScore).toBe(false);
        expect(diffsAfterTap).toBe(true);
        expect(centre.hasAttribute("data-diffs")).toBe(false);
    });

    it("views from the seat whose name the seating's row is pressed on, and from the next seat on the view button, moving turns as that seat's", async () => {
        const { host } = await mountLoadedReplay("double_ron");
        const pick = host.querySelectorAll<HTMLButtonElement>(".seating__pick")[2];

        pick.click();
        expect(host.querySelector(".seating__seat--viewer .seating__name")?.textContent).toBe(
            pick.textContent,
        );

        button(host, ".seating__action").click();
        expect(textOf(host, ".nameplate--bottom .nameplate__name")).toBe(pick.textContent);
        const nextSeat = textOf(host, ".nameplate--right .nameplate__name");

        button(host, ".replay-controls__option--view").click();
        button(host, ".replay-controls__move--nextTurn").click();
        expect(textOf(host, ".nameplate--bottom .nameplate__name")).toBe(nextSeat);
        expect(host.querySelectorAll(".board-local .hand .tile").length).toBe(14);
    });

    it("holds a deep link on the seating while the sound is on, the wheel moving nothing, then plays a step on's sounds until the reader turns them off from the cog", async () => {
        const { clock, host, sound } = await mountLoadedReplay("riichi", "?round=0&step=10", {
            soundOn: true,
        });
        expect(wheel(element(host, ".game-board"), 100)).toBe(false);
        expect(position(host)).toBe("East 1 Step 11 of 28");
        expect(document.activeElement).toBe(button(host, ".seating__action"));

        button(host, ".seating__action").click();
        button(host, ".replay-controls__move--next").click();
        expect(sound.played).toEqual(["yuki.riichi"]);

        clock.advanceTo(clock.elapsedNow() + DISCARD_LANDING_MS);
        expect(sound.played).toEqual(["yuki.riichi", "discard"]);

        button(host, ".game-menu__toggle").click();
        expect(host.querySelectorAll(".game-menu__status")).toHaveLength(0);

        button(host, '[data-setting="sound"] [role="switch"]').click();
        button(host, ".replay-controls__move--next").click();
        expect(sound.played).toEqual(["yuki.riichi", "discard"]);
        expect(sound.setting).toEqual({ sound_on: false });
    });

    it("asks before leaving for the lobby, taking no key, wheel or click of the reader's until Stay or Escape goes back", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=3");
        const shown = position(host);

        button(host, ".leave-button").click();
        await settle();
        expect(document.activeElement).toBe(button(host, ".leave-confirm__stay"));
        expect(element(host, ".leave-confirm__leave").getAttribute("href")).toBe(LINKS.lobby);
        expect(element(host, ".leave-button").closest("[inert]")).not.toBeNull();
        const followed = vi.fn((event: Event) => event.preventDefault());
        element(host, ".leave-confirm__leave").addEventListener("click", followed);
        pressKey(element(host, ".leave-confirm__leave"), " ");
        expect(followed).toHaveBeenCalledOnce();
        pressOnFocus(host, "ArrowRight");
        wheel(element(host, ".game-board"), 100);
        expect(position(host)).toBe(shown);

        expect(pressOnFocus(host, "Escape")).toBe(rootOf(host));
        expect(host.querySelector(".leave-confirm")).toBeNull();
        pressOnFocus(host, "ArrowRight");
        expect(position(host)).not.toBe(shown);
    });

    it("offers a game's own settings too, and keeps a change for the next game", async () => {
        onTestFinished(() => localStorage.clear());
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=0");
        button(host, ".game-menu__toggle").click();

        for (const setting of ["keepAutoWin", "keyHints", "rightClick", "stickers"]) {
            const row = button(host, `[data-setting="${setting}"] [role="switch"]`);
            const before = row.getAttribute("aria-checked");
            row.click();
            expect(row.getAttribute("aria-checked"), setting).not.toBe(before);
        }

        expect(storedSetting(AUTO_WIN_SETTING_KEY)).toEqual({ keepBetweenRounds: true });
        expect(storedSetting(INPUT_SETTING_KEY)).toEqual({
            discardClicks: "one",
            doubleClick: false,
            keyHints: true,
            rightClick: false,
        });
        expect(storedSetting(STICKER_SETTING_KEY)).toEqual({ stickers: false });
    });

    it("plays a landing clack at once when the reader steps on, and drops it when they step back before its tile lands", async () => {
        const { clock, host, sound } = await mountLoadedReplay("riichi", "?round=0&step=0", {
            soundOn: true,
        });
        button(host, ".seating__action").click();
        const next = button(host, ".replay-controls__move--next");

        next.click();
        expect(sound.played).toEqual([]);

        next.click();
        expect(sound.played).toEqual(["discard"]);

        next.click();
        expect(sound.played).toEqual(["discard"]);

        button(host, ".replay-controls__move--prev").click();
        expect(sound.played).toEqual(["discard"]);

        clock.advanceTo(clock.elapsedNow() + DISCARD_LANDING_MS);
        expect(sound.played).toEqual(["discard"]);
        expect(position(host)).toBe("East 1 Step 3 of 28");
    });

    it("shows the hands a round's result reveals face up while the other hands hide", async () => {
        const { host } = await mountLoadedReplay("double_ron", "?round=0&step=10", {
            prefs: { ...DEFAULT_REPLAY_PREFS, hideHands: true },
        });
        expect(textOf(host, ".round-end-result__winner")).toBe("Alice");
        expect(["right", "top", "left"].map((seat) => handTiles(host, seat))).toEqual([
            { backs: 0, tiles: 13 },
            { backs: 0, tiles: 13 },
            { backs: 13, tiles: 13 },
        ]);
    });
});

describe("mountReplayView - focus", () => {
    it("takes the focus back to its root when the control holding it can no longer act, so its keys go on", async () => {
        const { host } = await mountLoadedReplay("double_ron", "?round=0&step=10");
        const nextWinner = button(host, ".round-end-result__next");
        nextWinner.focus();

        nextWinner.click();
        const focused = document.activeElement;
        pressOnFocus(host, "ArrowLeft");

        expect(focused).toBe(rootOf(host));
        expect(textOf(host, ".round-end-result__winner")).toBe("Alice");
    });
});

describe("mountReplayView - seating and game end", () => {
    it("closes the seating on the first step, and with the sound off never opens it where the address names a position", async () => {
        const { host } = await mountLoadedReplay("riichi", "");
        pressKey(rootOf(host), "ArrowRight");
        expect(position(host)).toBe("East 1 Step 2 of 28");
        expect(host.querySelector(".seating")).toBeNull();

        const deepLinked = await mountLoadedReplay("riichi", "?round=0&step=0");
        expect(deepLinked.host.querySelector(".seating")).toBeNull();
    });
});

describe("mountReplayView - round list", () => {
    it("moves between rounds by key without stepping the replay, then opens the chosen deal", async () => {
        const { host } = await mountLoadedReplay("double_ron_on_honba", "?round=1&step=4");
        button(host, ".replay-controls__option--rounds").click();

        const below = pressOnFocus(host, "ArrowDown");
        pressOnFocus(host, "ArrowRight");
        expect(position(host)).toBe("East 2, 1 honba Step 5 of 85");

        assert(below instanceof HTMLButtonElement);
        below.click();
        expect(host.querySelector(".round-list")).toBeNull();
        expect(position(host)).toMatch(/^East 2, 2 honba Step 1 of/);
        expect(document.activeElement).toBe(button(host, ".replay-controls__option--rounds"));
    });
});

describe("mountReplayView - hidden controls", () => {
    it("hides the moves with the menu open over them, ending a held step, while the keys still step, and brings them back", async () => {
        const { clock, host, savedPrefs } = await mountLoadedReplay("riichi", "?round=0&step=2");
        button(host, ".replay-controls__option--tools").click();
        button(host, ".replay-controls__move--next").dispatchEvent(
            new PointerEvent("pointerdown", { bubbles: true, button: 0, isPrimary: true }),
        );
        const held = position(host);

        button(host, ".replay-controls__toggle").click();
        clock.advanceTo(clock.elapsedNow() + 10 * HOLD_DELAY_MS);
        expect(position(host)).toBe(held);
        expect(host.querySelector(".replay-controls--hidden")).not.toBeNull();
        expect(host.querySelector(".replay-tools")).toBeNull();
        expect(savedPrefs.at(-1)?.showControls).toBe(false);

        pressKey(rootOf(host), "ArrowRight");
        expect(position(host)).not.toBe(held);

        button(host, ".replay-controls__toggle").click();
        expect(host.querySelector(".replay-controls--hidden")).toBeNull();
        expect(host.querySelector(".replay-tools")).toBeNull();
    });

    it("ends a held step and keeps the keys on the page when a resize hides the button in use", async () => {
        const { clock, host } = await mountLoadedReplay("riichi", "?round=0&step=2");
        const next = button(host, ".replay-controls__move--next");
        next.focus();
        next.dispatchEvent(
            new PointerEvent("pointerdown", { bubbles: true, button: 0, isPrimary: true }),
        );
        const held = position(host);

        Object.assign(next, { checkVisibility: () => false, hasPointerCapture: () => false });
        next.blur();
        clock.advanceTo(clock.elapsedNow() + 10 * HOLD_DELAY_MS);

        expect(position(host)).toBe(held);
        expect(document.activeElement).toBe(rootOf(host));
    });
});

describe("mountReplayView - tools", () => {
    it("opens the hand in the hand analysis page from its item and once per press of A, the draw last with the discard that followed", async () => {
        const { host, opened } = await mountLoadedReplay("riichi", "?round=0&step=2");

        button(host, ".replay-controls__option--tools").click();
        button(host, ".replay-tools__analyze").click();
        const menuAfter = host.querySelector(".replay-tools");
        pressKey(rootOf(host), "ArrowDown");
        const prevented = pressKey(rootOf(host), "a", { code: "KeyA" });
        pressKey(rootOf(host), "a", { code: "KeyA", repeat: true });

        expect(menuAfter).toBeNull();
        expect(prevented).toBe(true);
        expect(opened).toEqual([
            "/tools/analysis?q=1308m268p168s234z",
            "/tools/analysis?q=1308m268p168s234z2m&d=8m",
        ]);
    });

    it("opens a sanma hand in the analysis of sanma's tiles", async () => {
        const { answer, host, opened } = mountReplay("?round=0&step=2");
        await answer({ content: sanmaReplayBytes("exhaustive_draw"), ok: true });

        pressKey(rootOf(host), "a", { code: "KeyA" });

        expect(opened).toEqual([expect.stringMatching(/^\/tools\/analysis\?.*&mode=sanma$/u)]);
    });

    it("gives way to the round list, and the round list to it", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=2");

        button(host, ".replay-controls__option--tools").click();
        button(host, ".replay-controls__option--rounds").click();
        expect(host.querySelector(".replay-tools")).toBeNull();
        expect(host.querySelector(".round-list")).not.toBeNull();

        button(host, ".replay-controls__option--tools").click();
        expect(host.querySelector(".round-list")).toBeNull();
        expect(host.querySelector(".replay-tools")).not.toBeNull();
    });

    it("opens the wall in the menu's place, which stays open through a step, a change of seat, a text selected out of it and a result's buttons, and closes on Escape from anywhere back to the menu's button", async () => {
        const { copied, host } = await mountLoadedReplay("double_ron_on_honba", "?round=2&step=2");
        const viewed = textOf(host, ".nameplate--bottom .nameplate__name");

        button(host, ".replay-controls__option--tools").click();
        button(host, ".replay-tools__wall").click();
        expect(host.querySelector(".replay-tools")).toBeNull();
        expect(document.activeElement).toBe(button(host, ".replay-wall__close"));

        button(host, ".replay-controls__move--next").click();
        element(host, ".nameplate--right").click();
        expect(position(host)).toMatch(/Step 4 of/);
        expect(textOf(host, ".nameplate--bottom .nameplate__name")).not.toBe(viewed);

        button(host, ".replay-wall__copy").click();
        await settle();
        expect(copied).toHaveLength(1);
        expect(textOf(host, ".replay-wall__value")).toBe(
            createHash("sha256").update(copied[0]).digest("hex"),
        );
        expect(host.querySelector(".replay-status__copy--copied")).not.toBeNull();

        element(host, ".replay-wall__value").dispatchEvent(pointer("pointerdown"));
        click(element(host, ".game-board"), 1);
        expect(host.querySelector(".replay-wall")).not.toBeNull();

        pressKey(rootOf(host), "PageDown");
        pressKey(rootOf(host), "ArrowLeft");
        button(host, ".round-end-result__prev").click();
        button(host, ".round-end-result__next").click();
        button(host, ".round-end-result__confirm").click();
        expect(position(host)).toMatch(/Step 1 of/);
        expect(host.querySelector(".replay-wall")).not.toBeNull();

        pressKey(rootOf(host), "Escape");
        expect(host.querySelector(".replay-wall")).toBeNull();
        expect(document.activeElement).toBe(button(host, ".replay-controls__option--tools"));

        button(host, ".replay-controls__option--tools").click();
        button(host, ".replay-tools__wall").click();
        pressKey(button(host, ".replay-wall__close"), "Escape");
        expect(host.querySelector(".replay-wall")).toBeNull();
        expect(document.activeElement).toBe(button(host, ".replay-controls__option--tools"));
    });

    it("opens the wall from the dora too, which takes the focus back, and gives way to the round list", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=2");
        const dora = button(host, "button.board-dora__tiles");

        dora.click();
        button(host, ".replay-wall__close").click();
        expect(host.querySelector(".replay-wall")).toBeNull();
        expect(document.activeElement).toBe(dora);

        dora.click();
        button(host, ".replay-controls__option--rounds").click();
        expect(host.querySelector(".replay-wall")).toBeNull();
        expect(host.querySelector(".round-list")).not.toBeNull();
    });

    it("offers a finished archive's AI-review download from the seating on", async () => {
        const { host } = await mountLoadedReplay("full_game");

        button(host, ".replay-controls__option--tools").click();
        const link = host.querySelector(".replay-tools__ai-review");

        expect(host.querySelector(".seating__action")).not.toBeNull();
        expect(link?.getAttribute("href")).toBe(LINKS.aiReview);
        expect(link?.hasAttribute("download")).toBe(true);
        expect(document.activeElement).toBe(link);
    });

    it("offers no AI-review download on a damaged archive", async () => {
        const read = readReplayFile(engineReplayBytes("pao"));
        assert(read.ok);
        const { answer, host } = mountReplay();
        await answer({
            content: encodeReplayRecords([
                { [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION },
                ...read.lines.slice(0, 9).map((line) => line.raw),
                "broken",
            ]),
            ok: true,
        });

        button(host, ".replay-controls__option--tools").click();

        expect(host.querySelector(".replay-status__incomplete")).not.toBeNull();
        expect(host.querySelector(".replay-tools")).not.toBeNull();
        expect(host.querySelector(".replay-tools__ai-review")).toBeNull();
    });
});
