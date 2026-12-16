import { describe, expect, it, onTestFinished } from "vitest";

import {
    FULL_TURN_TILE,
    type FakeConnection,
    JOIN,
    PROMPT_WAIT_ID,
    mountInDocumentAtCallPrompt,
    mountWithFakes,
    openCallPrompt,
    openFullTurn,
    press,
    pressKey,
} from "#tests/fixtures/game-view";
import { fakeLanguageSwitch, resetPageLanguage } from "#tests/fixtures/language";
import { loadSeatScenario, receivedThrough } from "#tests/fixtures/seat-transcripts";
import {
    AUTO_WIN_SETTING_KEY,
    DEFAULT_AUTO_WIN_SETTING,
    DEFAULT_INPUT_SETTING,
    INPUT_SETTING_KEY,
    readAutoWinSetting,
    readInputSetting,
} from "@/entities/client";
import { SHORTCUT_SETTLE_MS } from "@/entities/client/ui/play-input";
import { DISCARD_LANDING_MS, DRAW_HOLD_MS } from "@/entities/table";
import { applyBoardAppearanceChange, localStore } from "@/shared/lib";
import { buildPassAction } from "@/shared/protocol";
import { type GameViewDeps } from "@/views/game";

const FULL_TURN_FREE_TILE = 8;

/** Receive the call prompt scenario's messages after its prompt, through its turn after the chi. */
function receiveThroughTurn(socket: FakeConnection): void {
    const { transcript } = loadSeatScenario("call_prompt_seat_1");
    const toPrompt = receivedThrough(transcript, "prompt").length;
    for (const payload of receivedThrough(transcript, "turn").slice(toPrompt)) {
        socket.handlers.onMessage(payload);
    }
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
    return host.querySelector(".game-menu__keep-auto-win")?.getAttribute("aria-checked");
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
        .querySelector('.game__play .game-menu__tab[aria-pressed="true"]')
        ?.getAttribute("data-tab");
}

/** Press `key` where the focus is. */
function keyOnFocus(key: string): void {
    document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }),
    );
}

/** Whether the menu stays open after Ctrl+Escape and an input method's Escape on one of its controls. */
function menuOpenAfterHeldEscapes(host: HTMLElement): boolean {
    const gameTab = host.querySelector<HTMLElement>('.game__play .game-menu__tab[data-tab="game"]');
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
    return host.querySelector(".game__play .game-menu__panel") !== null;
}

function openBoardSettings(host: HTMLElement): void {
    press(host, ".game-menu__toggle");
    press(host, '.game-menu__tab[data-tab="board"]');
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
    it("keeps right-click disabled across mounts without disabling Escape to pass", () => {
        const inputSetting = inputSettingInBrowser();
        const first = mountInputMenu(inputSetting);
        press(first.host, ".game-menu__right-click");
        expect(JSON.parse(localStorage.getItem(INPUT_SETTING_KEY) ?? "null")).toEqual({
            keyHints: false,
            rightClick: false,
        });

        const next = mountInputMenu(inputSetting);
        const nextChecked = next.host
            .querySelector(".game-menu__right-click")
            ?.getAttribute("aria-checked");
        pressKey(next.host, ".game-menu__right-click", "Escape");
        next.clock.advanceTo(next.clock.elapsedNow() + SHORTCUT_SETTLE_MS);
        pressKey(next.host, ".board-local .hand-tile", "Escape");
        expect([nextChecked, next.connections[0].sent]).toEqual([
            "false",
            [JOIN, buildPassAction(PROMPT_WAIT_ID)],
        ]);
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
        const before = keepSwitch(first.host);
        press(first.host, ".game-menu__keep-auto-win");
        const next = mountInDocumentAtCallPrompt({ autoWinSetting });
        press(next.host, ".game-menu__toggle");

        expect([
            before,
            keepSwitch(first.host),
            JSON.parse(localStorage.getItem(AUTO_WIN_SETTING_KEY) ?? "null"),
            keepSwitch(next.host),
            autoWinSwitchOn(next.host),
        ]).toEqual(["false", "true", { keepBetweenRounds: true }, "true", true]);
    });

    it("leaves the keys on the board while the menu is open: a press in it takes no focus, an arrow moves along the hand, and Escape closes it there", () => {
        const { host } = mountInDocumentAtCallPrompt();
        const board = host.querySelector<HTMLElement>(".game__play .game-board");
        const opened = pointerPress(host, ".game-menu__toggle");
        const openAfterHeldEscapes = menuOpenAfterHeldEscapes(host);
        pointerPress(host, '.game-menu__tab[data-tab="board"]');
        const afterTab = [document.activeElement === board, pressedTab(host)];
        keyOnFocus("ArrowRight");
        const tile = document.activeElement;
        keyOnFocus("Escape");

        expect([
            opened,
            openAfterHeldEscapes,
            afterTab,
            tile?.closest(".game__play .board-local .hand-tile") === tile,
            host.querySelector(".game__play .game-menu__panel"),
            document.activeElement === tile,
        ]).toEqual([true, true, [true, "board"], true, null, true]);
    });

    it("switches the page to Russian in place while a call waits, its menu open, sending nothing and reloading nothing", () => {
        onTestFinished(resetPageLanguage);
        const languages = fakeLanguageSwitch();
        const { connections, host, sink } = mountWithFakes({ setLanguage: languages.setLanguage });
        openCallPrompt(connections[0]);

        press(host, ".game-menu__toggle");
        press(host, '.game-menu__language-option[lang="ru"]');

        expect([
            languages.chosen,
            document.documentElement.lang,
            document.title,
            host.querySelector(".game__play .decision-controls__action--pass")?.textContent?.trim(),
            host.querySelector('.game__play .game-menu__language-option[aria-current="true"]')
                ?.textContent,
            host.querySelector(".game__play .game-menu__panel") !== null,
            connections[0].sent,
        ]).toEqual([["ru"], "ru", "Ronin - Игра", "Пас", "Русский", true, [JOIN]]);
        expect(sink.reload).not.toHaveBeenCalled();
    });

    it("leaves keys typed into the table image field during a prompt to the field and keeps the draft through a redraw", () => {
        const { connections, host } = mountWithFakes({
            setBoardAppearance: applyBoardAppearanceChange,
        });
        const field = promptWithImageDraft(connections[0], host, "https://example.com/dra");
        const sentBefore = connections[0].sent.length;

        const prevented = ["1", " ", "ArrowLeft", "ArrowRight"].map(
            (key) =>
                !field.dispatchEvent(
                    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }),
                ),
        );
        const sent = connections[0].sent.length - sentBefore;
        receiveThroughTurn(connections[0]);

        expect([
            prevented,
            sent,
            host.querySelector<HTMLInputElement>(".game__play .board-image__url")?.value,
        ]).toEqual([[false, false, false, false], 0, "https://example.com/dra"]);
    });
});

describe("mountGameView sounds", () => {
    it("plays the discard that offers the player a chi with one clack as its tile lands, its decision chime with it", () => {
        const { clock, connections, sound } = mountWithFakes();
        openCallPrompt(connections[0]);
        const atOnce = [...sound.played];
        clock.advanceTo(DISCARD_LANDING_MS - 1);
        const beforeLanding = [...sound.played];
        clock.advanceTo(DISCARD_LANDING_MS);

        expect([atOnce, beforeLanding, sound.played]).toEqual([[], [], ["discard", "decision"]]);
    });

    it("plays no sound once the player turns it off, not even a clack whose tile is still landing", () => {
        const { clock, connections, host, sound } = mountWithFakes();
        openCallPrompt(connections[0]);

        press(host, ".game-menu__toggle");
        press(host, ".game-menu__sound");
        receiveThroughTurn(connections[0]);
        clock.advanceTo(DISCARD_LANDING_MS);

        expect(sound.played).toEqual([]);
    });

    it.each([
        [
            "the player keeps animations off",
            { motionSetting: { load: () => ({ animations: false }), save: () => {} } },
        ],
        ["the system reduces motion", { prefersReducedMotion: true }],
    ] as const)("plays a discard's clack at once while %s", (_case, overrides) => {
        const { connections, sound } = mountWithFakes(overrides);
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
            clock.advanceTo(1000);
            const heardBefore = sound.played.length;
            press(host, `.board-local [data-tile-id="${tileId}"]`);
            clock.advanceTo(1100);
            const unconfirmed = sound.played.slice(heardBefore);
            connections[0].handlers.onMessage(answer);
            connections[0].handlers.onMessage(draw);

            expect([
                unconfirmed,
                heard.map(([at]) => {
                    clock.advanceTo(at);
                    return sound.played.slice(heardBefore);
                }),
            ]).toEqual([[], heard.map(([, cues]) => cues)]);
        },
    );
});
