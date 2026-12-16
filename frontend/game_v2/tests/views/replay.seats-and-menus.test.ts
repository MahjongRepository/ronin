import { afterEach, assert, describe, expect, it, vi } from "vitest";

import { resetPageLanguage } from "#tests/fixtures/language";
import { encodeReplayRecords } from "#tests/fixtures/replay-records";
import {
    LINKS,
    type MountedReplay,
    button,
    element,
    mountLoadedReplay,
    mountReplay,
    mounts,
    position,
    pressKey,
    rootOf,
    textOf,
    wheel,
} from "#tests/fixtures/replay-view";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { type SoundCue } from "@/entities/client";
import { DEFAULT_REPLAY_PREFS } from "@/entities/replay";
import { DISCARD_LANDING_MS, readReplayFile } from "@/entities/table";
import { REPLAY_VERSION, WIRE_KEY } from "@/shared/protocol";
import { REPLAY_URL_WRITE_INTERVAL_MS } from "@/views/replay";

function soundsAfter(
    sound: MountedReplay["sound"],
    actions: readonly (() => void)[],
): SoundCue[][] {
    return actions.map((action) => {
        action();
        return [...sound.played];
    });
}

/** Press `key` on the focused element and return the element focused after it. */
function pressOnFocus(host: HTMLElement, key: string): Element | null {
    pressKey(document.activeElement ?? host, key);
    return document.activeElement;
}

/** A seat's hand on the board as its tile count and how many of them are backs. */
function handTiles(host: HTMLElement, seat: string): [number, number] {
    return [
        host.querySelectorAll(`.board-area--${seat}-hand .tile`).length,
        host.querySelectorAll(`.board-area--${seat}-hand .tile-back`).length,
    ];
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
    it("draws the seat whose plate or centre score is pressed at the bottom and writes it into the address", async () => {
        const { clock, host, written } = await mountLoadedReplay("double_ron", "?round=0&step=10");
        const right = textOf(host, ".nameplate--right .nameplate__name");

        button(host, ".nameplate--right").click();
        const afterPlate = textOf(host, ".nameplate--bottom .nameplate__name");
        host.querySelector<HTMLElement>(
            ".board-center__seat--top .board-center__score-line",
        )?.click();
        clock.advanceTo(REPLAY_URL_WRITE_INTERVAL_MS);

        expect(afterPlate).toBe(right);
        expect(written.at(-1)).toBe("?round=0&step=10&seat=3");
    });

    it("views from the seat whose name the seating's row is pressed on, and from the next seat on the view button, moving turns as that seat's", async () => {
        const { host } = await mountLoadedReplay("double_ron");
        const [, , pick] = host.querySelectorAll<HTMLButtonElement>(".seating__pick");

        pick.click();
        const marked = host.querySelector(".seating__seat--viewer .seating__name")?.textContent;
        button(host, ".seating__action").click();
        const names = [".nameplate--bottom", ".nameplate--right"].map((place) =>
            textOf(host, `${place} .nameplate__name`),
        );
        button(host, ".replay-controls__option--view").click();
        button(host, ".replay-controls__move--nextTurn").click();

        expect([marked, names[0], textOf(host, ".nameplate--bottom .nameplate__name")]).toEqual([
            pick.textContent,
            pick.textContent,
            names[1],
        ]);
        expect(host.querySelectorAll(".board-local .hand .tile").length).toBe(14);
    });

    it("holds a deep link on the seating while the sound is on, the wheel moving nothing, then plays a step on's sounds until the reader turns them off from the cog", async () => {
        const { clock, host, sound } = await mountLoadedReplay("riichi", "?round=0&step=10", {
            soundOn: true,
        });
        const held = [
            wheel(element(host, ".game-board"), 100),
            position(host),
            document.activeElement === button(host, ".seating__action"),
        ];

        button(host, ".seating__action").click();
        const heard = soundsAfter(sound, [
            () => button(host, ".replay-controls__move--next").click(),
            () => clock.advanceTo(clock.elapsedNow() + DISCARD_LANDING_MS),
        ]);
        button(host, ".game-menu__toggle").click();
        const statusRows = host.querySelectorAll(".game-menu__status-row").length;
        button(host, ".game-menu__sound").click();
        button(host, ".replay-controls__move--next").click();

        expect(held).toEqual([false, "East 1 Step 11 of 28", true]);
        expect([heard, sound.played, sound.setting, statusRows]).toEqual([
            [["yuki.riichi"], ["yuki.riichi", "discard"]],
            ["yuki.riichi", "discard"],
            { sound_on: false },
            0,
        ]);
    });

    it("plays a landing clack at once when the reader steps on, and drops it when they step back before its tile lands", async () => {
        const { clock, host, sound } = await mountLoadedReplay("riichi", "?round=0&step=0", {
            soundOn: true,
        });
        button(host, ".seating__action").click();
        function next(): void {
            button(host, ".replay-controls__move--next").click();
        }

        const heard = soundsAfter(sound, [
            next,
            next,
            next,
            () => button(host, ".replay-controls__move--prev").click(),
            () => clock.advanceTo(clock.elapsedNow() + DISCARD_LANDING_MS),
        ]);

        expect([heard, position(host)]).toEqual([
            [[], ["discard"], ["discard"], ["discard"], ["discard"]],
            "East 1 Step 3 of 28",
        ]);
    });

    it("shows the hands a round's result reveals face up while the other hands hide", async () => {
        const { host } = await mountLoadedReplay("double_ron", "?round=0&step=10", {
            prefs: { ...DEFAULT_REPLAY_PREFS, hideHands: true },
        });
        expect(textOf(host, ".round-end-result__winner")).toBe("Alice");
        expect(["right", "top", "left"].map((seat) => handTiles(host, seat))).toEqual([
            [13, 0],
            [13, 0],
            [13, 13],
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
        const deepLinked = await mountLoadedReplay("riichi", "?round=0&step=0");

        expect([position(host), host.querySelector(".seating")]).toEqual([
            "East 1 Step 2 of 28",
            null,
        ]);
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
            "/play/analysis?q=1308m268p168s234z",
            "/play/analysis?q=1308m268p168s234z2m&d=8m",
        ]);
    });

    it("gives way to the round list, and the round list to it", async () => {
        const { host } = await mountLoadedReplay("riichi", "?round=0&step=2");

        button(host, ".replay-controls__option--tools").click();
        button(host, ".replay-controls__option--rounds").click();
        const listOpened = [
            host.querySelector(".replay-tools"),
            host.querySelector(".round-list") !== null,
        ];
        button(host, ".replay-controls__option--tools").click();

        expect(listOpened).toEqual([null, true]);
        expect(host.querySelector(".round-list")).toBeNull();
        expect(host.querySelector(".replay-tools")).not.toBeNull();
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
