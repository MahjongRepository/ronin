import { KITA_BY_PLATE_KEY, pageKitaByPlate } from "@ronin/shared/board-appearance";
import { assert, describe, expect, it, onTestFinished } from "vitest";

import {
    FULL_TURN_TILE,
    type FakeConnection,
    JOIN,
    mountInDocumentAtCallPrompt,
    mountWithFakes,
    openCallPrompt,
    openFullTurn,
    press,
} from "#tests/fixtures/game-view";
import { fakeLanguageSwitch, resetPageLanguage } from "#tests/fixtures/language";
import { loadSanmaScenario } from "#tests/fixtures/sanma";
import { loadSeatScenario, receivedThrough } from "#tests/fixtures/seat-transcripts";
import {
    AUTO_WIN_SETTING_KEY,
    DEFAULT_AUTO_WIN_SETTING,
    DEFAULT_INPUT_SETTING,
    INPUT_SETTING_KEY,
    readAutoWinSetting,
    readInputSetting,
} from "@/entities/client";
import { DISCARD_LANDING_MS, DRAW_HOLD_MS } from "@/entities/table";
import { announceCallGather } from "@/entities/table/ui/call-gather";
import { applyBoardAppearanceChange, localStore, restoreBoardSettings } from "@/shared/lib";
import { type GameViewDeps } from "@/views/game";

const FULL_TURN_FREE_TILE = 8;

/** Receive the call prompt scenario's messages after its prompt, through its turn after the chi. */
function receiveThroughTurn(socket: FakeConnection): void {
    const { transcript } = loadSeatScenario("call_prompt_seat_1");
    const toPrompt = receivedThrough(transcript, "prompt").length;
    socket.receiveAtServerPace(receivedThrough(transcript, "turn").slice(toPrompt));
}

function inputSettingInBrowser(): GameViewDeps["inputSetting"] {
    localStorage.setItem(INPUT_SETTING_KEY, JSON.stringify({ rightClick: "invalid" }));
    onTestFinished(() => localStorage.removeItem(INPUT_SETTING_KEY));
    return localStore(INPUT_SETTING_KEY, readInputSetting, DEFAULT_INPUT_SETTING);
}

function autoWinSwitchOn(host: HTMLElement): boolean | undefined {
    return host
        .querySelector('.play-switch[title="Auto win"]')
        ?.classList.contains("play-switch--on");
}

function keepSwitch(host: HTMLElement): string | null | undefined {
    return host
        .querySelector('[data-setting="keepAutoWin"] [role="switch"]')
        ?.getAttribute("aria-checked");
}

function mountInputMenu(
    inputSetting: GameViewDeps["inputSetting"],
): ReturnType<typeof mountInDocumentAtCallPrompt> {
    const mounted = mountInDocumentAtCallPrompt({ inputSetting });
    press(mounted.host, ".game-menu__toggle");
    return mounted;
}

/** A mouse's press and click on the control: whether the press kept the focus where it was. */
function pointerPress(host: HTMLElement, selector: string): boolean {
    const control = host.querySelector(`.game__play ${selector}`);
    if (control === null) {
        throw new Error(`nothing matches ${selector}`);
    }
    const kept = !control.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, cancelable: true }),
    );
    press(host, selector);
    return kept;
}

function pressedTab(host: HTMLElement): string | null | undefined {
    return host
        .querySelector('.game__play .settings-tabs__tab[aria-pressed="true"]')
        ?.getAttribute("data-tab");
}

/** Press `key` where the focus is. */
function keyOnFocus(key: string): void {
    document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }),
    );
}

function openBoardSettings(host: HTMLElement): void {
    press(host, ".game-menu__toggle");
    press(host, '.settings-tabs__tab[data-tab="board"]');
}

function promptWithImageDraft(
    socket: FakeConnection,
    host: HTMLElement,
    draft: string,
): HTMLInputElement {
    openCallPrompt(socket);
    openBoardSettings(host);
    const field = host.querySelector<HTMLInputElement>(".game__play .board-image__url");
    if (field === null) {
        throw new Error("no table image field");
    }
    field.focus();
    field.value = draft;
    return field;
}

describe("mountGameView settings", () => {
    it("keeps right-click disabled across mounts", () => {
        const inputSetting = inputSettingInBrowser();
        const first = mountInputMenu(inputSetting);
        press(first.host, '[data-setting="rightClick"] [role="switch"]');
        expect(JSON.parse(localStorage.getItem(INPUT_SETTING_KEY) ?? "null")).toEqual({
            discardClicks: "one",
            doubleClick: false,
            keyHints: false,
            rightClick: false,
        });

        const next = mountInputMenu(inputSetting);
        expect(
            next.host
                .querySelector('[data-setting="rightClick"] [role="switch"]')
                ?.getAttribute("aria-checked"),
        ).toBe("false");
    });

    it("defaults keeping Auto win off over a bad stored value and starts the next game with Auto win kept on", () => {
        localStorage.setItem(
            AUTO_WIN_SETTING_KEY,
            JSON.stringify({ keepBetweenRounds: "invalid" }),
        );
        onTestFinished(() => localStorage.removeItem(AUTO_WIN_SETTING_KEY));
        const autoWinSetting = localStore(
            AUTO_WIN_SETTING_KEY,
            readAutoWinSetting,
            DEFAULT_AUTO_WIN_SETTING,
        );
        const first = mountInDocumentAtCallPrompt({ autoWinSetting });
        press(first.host, ".game-menu__toggle");
        expect(keepSwitch(first.host)).toBe("false");

        press(first.host, '[data-setting="keepAutoWin"] [role="switch"]');
        expect(keepSwitch(first.host)).toBe("true");
        expect(JSON.parse(localStorage.getItem(AUTO_WIN_SETTING_KEY) ?? "null")).toEqual({
            keepBetweenRounds: true,
        });

        const next = mountInDocumentAtCallPrompt({ autoWinSetting });
        press(next.host, ".game-menu__toggle");
        expect(keepSwitch(next.host)).toBe("true");
        expect(autoWinSwitchOn(next.host)).toBe(true);
    });

    it("leaves the keys on the board while the menu is open: a press in it takes no focus, a letter key picks a control, and Escape closes it there", () => {
        const { host } = mountInDocumentAtCallPrompt();
        const board = host.querySelector<HTMLElement>(".game__play .game-board");
        expect(pointerPress(host, ".game-menu__toggle")).toBe(true);

        const gameTab = host.querySelector<HTMLElement>(
            '.game__play .settings-tabs__tab[data-tab="game"]',
        );
        gameTab?.focus();
        for (const held of [{ ctrlKey: true }, { isComposing: true }]) {
            gameTab?.dispatchEvent(
                new KeyboardEvent("keydown", {
                    bubbles: true,
                    cancelable: true,
                    key: "Escape",
                    ...held,
                }),
            );
        }
        expect(host.querySelector(".game__play .game-menu__panel")).not.toBeNull();

        pointerPress(host, '.settings-tabs__tab[data-tab="board"]');
        expect(document.activeElement).toBe(board);
        expect(pressedTab(host)).toBe("board");

        document.activeElement?.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, code: "KeyJ", key: "j" }),
        );
        expect(host.querySelector(".game__play .decision-controls__action--picked")).not.toBeNull();

        keyOnFocus("Escape");
        expect(host.querySelector(".game__play .game-menu__panel")).toBeNull();
        expect(document.activeElement).toBe(board);

        press(host, ".game-menu__toggle");
        host.querySelector<HTMLElement>(".game__play .settings-header__close")?.focus();
        press(host, ".settings-header__close");
        expect(host.querySelector(".game__play .game-menu__panel")).toBeNull();
        expect(document.activeElement).toBe(host.querySelector(".game__play .game-menu__toggle"));
    });

    it("opens the game's info from the menu's row in the menu's place", () => {
        const { host } = mountInDocumentAtCallPrompt();
        press(host, ".game-menu__toggle");
        press(host, ".game-menu__info");

        expect(host.querySelector(".game__play .game-menu__panel")).toBeNull();
        expect(host.querySelector(".game__play .game-info")).not.toBeNull();
    });

    it("switches the page to Russian in place while a call waits, its menu open, sending nothing and reloading nothing", () => {
        onTestFinished(resetPageLanguage);
        const languages = fakeLanguageSwitch();
        const { connections, host, sink } = mountWithFakes({ setLanguage: languages.setLanguage });
        openCallPrompt(connections[0]);

        press(host, ".game-menu__toggle");
        press(host, '[data-setting="language"] [lang="ru"]');

        expect(languages.chosen).toEqual(["ru"]);
        expect(document.documentElement.lang).toBe("ru");
        expect(document.title).toBe("Ronin - Игра");
        expect(
            host.querySelector(".game__play .decision-controls__action--pass")?.textContent?.trim(),
        ).toBe("Пас");
        expect(
            host.querySelector('.game__play [data-setting="language"] [aria-current="true"]')
                ?.textContent,
        ).toBe("Русский");
        expect(host.querySelector(".game__play .game-menu__panel")).not.toBeNull();
        expect(connections[0].sent).toEqual([JOIN]);
        expect(sink.reload).not.toHaveBeenCalled();
    });

    it("leaves keys typed into the table image field during a prompt to the field and keeps the draft through a redraw", () => {
        const { connections, host } = mountWithFakes({
            setBoardAppearance: applyBoardAppearanceChange,
        });
        const field = promptWithImageDraft(connections[0], host, "https://example.com/dra");
        const sentBefore = connections[0].sent.length;

        for (const [key, code] of [
            ["j", "KeyJ"],
            [" ", "Space"],
            ["ArrowLeft", "ArrowLeft"],
            ["ArrowRight", "ArrowRight"],
        ]) {
            const notPrevented = field.dispatchEvent(
                new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code, key }),
            );
            expect(notPrevented, key).toBe(true);
        }
        expect(connections[0].sent).toHaveLength(sentBefore);

        receiveThroughTurn(connections[0]);
        expect(host.querySelector<HTMLInputElement>(".game__play .board-image__url")?.value).toBe(
            "https://example.com/dra",
        );
    });

    it("lays the set-aside Norths by their owners' names until the player moves them to the corner, and keeps that choice for the next game", () => {
        onTestFinished(() => {
            applyBoardAppearanceChange({ on: false, setting: "kitaByPlate" });
            localStorage.removeItem(KITA_BY_PLATE_KEY);
        });
        restoreBoardSettings();
        const { connections, host } = mountWithFakes({
            setBoardAppearance: applyBoardAppearanceChange,
        });
        const { transcript } = loadSanmaScenario("nuki_robbed_seat_2");
        connections[0].handlers.onOpen();
        connections[0].receiveAtServerPace(receivedThrough(transcript, "ron prompt"));
        const laid = host.querySelectorAll(".norths__tile").length;
        expect(laid).toBeGreaterThan(0);
        expect(host.querySelectorAll(".board-rack .norths__tile")).toHaveLength(laid);

        openBoardSettings(host);
        press(host, '[data-setting="kitaByPlate"] [role="switch"]');
        expect(host.querySelector(".board-rack")).toBeNull();
        expect(host.querySelectorAll(".norths__tile")).toHaveLength(laid);

        document.documentElement.setAttribute("data-kita-by-plate", "");
        restoreBoardSettings();
        expect(pageKitaByPlate()).toBe(false);

        press(host, '[data-setting="kitaByPlate"] [role="switch"]');
        expect(host.querySelectorAll(".board-rack .norths__tile")).toHaveLength(laid);
        expect(host.querySelectorAll(".norths__tile")).toHaveLength(laid);
    });
});

describe("mountGameView sounds", () => {
    it("plays the discard that offers the player a chi with one clack as its tile lands, its decision chime with it", () => {
        const { clock, connections, sound } = mountWithFakes();
        openCallPrompt(connections[0]);
        const promptedAt = clock.elapsedNow();
        expect(sound.played).toEqual([]);

        clock.advanceTo(promptedAt + DISCARD_LANDING_MS - 1);
        expect(sound.played).toEqual([]);

        clock.advanceTo(promptedAt + DISCARD_LANDING_MS);
        expect(sound.played).toEqual(["discard", "decision"]);
    });

    it("ticks a kan's replacement draw when the board says the kan has settled", () => {
        const { clock, connections, host, sound } = mountWithFakes();
        const { transcript } = loadSeatScenario("riichi_kan_seat_1");
        const received = receivedThrough(transcript, "tsumo draw");
        connections[0].handlers.onOpen();
        connections[0].receiveAtServerPace(received.slice(0, -2));
        const calledAt = clock.elapsedNow();
        const board = host.querySelector<HTMLElement>(".game-board");
        assert(board);
        announceCallGather(board, { clacks: false, landsIn: 700, settlesIn: 700 });
        clock.advanceTo(calledAt + 150);
        const heardBefore = sound.played.length;
        for (const payload of received.slice(-2)) {
            connections[0].handlers.onMessage(payload);
        }
        clock.advanceTo(calledAt + 699);
        expect(sound.played.slice(heardBefore)).toEqual([]);
        clock.advanceTo(calledAt + 700);
        expect(sound.played.slice(heardBefore)).toEqual(["draw", "decision"]);
    });

    it("plays no sound once the player turns it off, not even a clack whose tile is still landing", () => {
        const { clock, connections, host, sound } = mountWithFakes();
        openCallPrompt(connections[0]);

        press(host, ".game-menu__toggle");
        press(host, '[data-setting="sound"] [role="switch"]');
        receiveThroughTurn(connections[0]);
        clock.advanceTo(clock.elapsedNow() + DISCARD_LANDING_MS);

        expect(sound.played).toEqual([]);
    });

    it("plays a discard's clack at once while the player keeps animations off", () => {
        const { connections, sound } = mountWithFakes({
            motionSetting: { load: () => ({ animations: false }), save: () => true },
        });
        openCallPrompt(connections[0]);

        expect(sound.played).toEqual(["discard", "decision"]);
    });

    it.each([
        {
            case: "a mismatched answer at once",
            heard: [[1100, ["discard", "draw"]]],
            tileId: FULL_TURN_FREE_TILE,
        },
        {
            case: "an adopted answer at its predicted landing",
            heard: [
                [1000 + DISCARD_LANDING_MS - 1, []],
                [1000 + DISCARD_LANDING_MS, ["discard"]],
                [1000 + DISCARD_LANDING_MS + DRAW_HOLD_MS - 1, ["discard"]],
                [1000 + DISCARD_LANDING_MS + DRAW_HOLD_MS, ["discard", "draw"]],
            ],
            tileId: FULL_TURN_TILE,
        },
    ] as const)(
        "plays a tapped discard's clack and the next draw's tick after $case",
        ({ heard, tileId }) => {
            const { clock, connections, host, sound } = mountWithFakes();
            const [answer, draw] = openFullTurn(connections[0]);
            const openedAt = clock.elapsedNow();
            clock.advanceTo(openedAt + 1000);
            const heardBefore = sound.played.length;
            press(host, `.board-local [data-tile-id="${tileId}"]`);
            clock.advanceTo(openedAt + 1100);
            expect(sound.played.slice(heardBefore)).toEqual([]);

            connections[0].handlers.onMessage(answer);
            connections[0].handlers.onMessage(draw);
            for (const [at, cues] of heard) {
                clock.advanceTo(openedAt + at);
                expect(sound.played.slice(heardBefore), `at ${at} ms`).toEqual(cues);
            }
        },
    );
});
