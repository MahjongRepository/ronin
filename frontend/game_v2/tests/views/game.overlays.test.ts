import { type CharacterId, characterStickers } from "@ronin/shared/characters";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";

import {
    type FakeOverrides,
    PROMPT_WAIT_ID,
    mountInDocument,
    mountInDocumentAtCallPrompt,
    mountWithFakes,
    openCallPrompt,
    press,
    pressKey,
    rotateLeave,
} from "#tests/fixtures/game-view";
import {
    loadSeatScenario,
    receivedPayload,
    receivedThrough,
} from "#tests/fixtures/seat-transcripts";
import { wirePayloadList } from "#tests/fixtures/wire";
import { STICKER_COOLDOWN_MS } from "@/entities/client";
import { WIRE_KEY, buildPassAction, buildStickerMessage } from "@/shared/protocol";

/** Whether the board and the page's controls in its corner are inert under the leave question. */
function inertAreas(host: HTMLElement): boolean[] {
    return [".board-layout", ".game-menu"].map(
        (selector) => host.querySelector(`.game__play ${selector}`)?.closest("[inert]") != null,
    );
}

describe("mountGameView leaving", () => {
    it("asks before handing a held seat to an AI, and Stay takes the question back, leaving nothing", () => {
        const { connections, host, sink } = mountWithFakes();
        openCallPrompt(connections[0]);

        rotateLeave(host).click();
        expect(host.querySelector(".game__play .leave-confirm__detail")?.textContent).toBe(
            "While the game goes on, an AI plays your seat.",
        );
        expect(rotateLeave(host).hidden).toBe(true);
        press(host, ".leave-confirm__stay");

        expect(host.querySelector(".game__play .leave-confirm")).toBeNull();
        expect(host.querySelector(".game__play .decision-controls__action")).not.toBeNull();
        expect(connections[0].disconnected).toBe(false);
        expect(sink.leaveToLobby).not.toHaveBeenCalled();
    });

    it("asks from the board's own button before leaving, and Stay gives the focus back to the board", async () => {
        const { connections, host } = mountInDocumentAtCallPrompt();
        const focused = document.activeElement;

        press(host, ".leave-button");
        await Promise.resolve();
        expect(document.activeElement?.className).toBe("leave-confirm__stay");
        press(host, ".leave-confirm__stay");

        expect(host.querySelector(".game__play .leave-confirm")).toBeNull();
        expect(document.activeElement).toBe(focused);
        expect(connections[0].disconnected).toBe(false);
    });

    it("closes the socket and leaves for the lobby once the player confirms leaving", () => {
        const { connections, host, sink } = mountWithFakes();
        openCallPrompt(connections[0]);

        rotateLeave(host).click();
        press(host, ".leave-confirm__leave");

        expect(connections[0].disconnected).toBe(true);
        expect(sink.leaveToLobby).toHaveBeenCalledOnce();
    });

    it("keeps the question modal: Stay takes the focus, the page under it is inert, and Escape stays and refocuses Lobby", async () => {
        const { connections, host, lobby } = mountInDocumentAtCallPrompt();
        lobby.focus();

        lobby.click();
        await Promise.resolve();
        expect(inertAreas(host)).toEqual([true, true]);
        expect(document.activeElement?.className).toBe("leave-confirm__stay");

        document.activeElement?.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
        );
        expect(inertAreas(host)).toEqual([false, false]);
        expect(host.querySelector(".game__play .leave-confirm")).toBeNull();
        expect(document.activeElement).toBe(lobby);
        expect(connections[0].disconnected).toBe(false);
    });
});

function arrowPicksTile(host: HTMLElement): boolean {
    document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }),
    );
    return host.querySelector(".game__play .hand-tile--armed") !== null;
}

describe("mountGameView keyboard focus", () => {
    it("gives the board the focus the opening screen's OK loses on the first draw, and the arrows reach the hand from it or the cog", async () => {
        const { connections, host } = mountInDocument();
        const { transcript } = loadSeatScenario("own_turn_seat_1");
        const toOpening = receivedThrough(transcript, "game started").length + 1;
        const toDraw = receivedThrough(transcript, "first draw");
        connections[0].handlers.onOpen();
        connections[0].receiveAtServerPace(toDraw.slice(0, toOpening));
        await Promise.resolve();
        expect(document.activeElement?.closest(".seating")).not.toBeNull();

        connections[0].receiveAtServerPace(toDraw.slice(toOpening));
        expect(document.activeElement?.classList.contains("game-board")).toBe(true);
        expect(arrowPicksTile(host)).toBe(true);

        host.querySelector<HTMLElement>(".game__play .game-menu__toggle")?.focus();
        expect(arrowPicksTile(host)).toBe(true);
    });
});

const SEATED_CHARACTER: CharacterId = 2;

/**
 * Mount into the document and play the own turn scenario to its first draw, its game's start naming the viewer's seat
 * `SEATED_CHARACTER`'s, not the default.
 */
function mountAtFirstDrawAsSeatedCharacter(
    overrides: FakeOverrides = {},
): ReturnType<typeof mountInDocument> {
    const mounted = mountInDocument(overrides);
    const { transcript } = loadSeatScenario("own_turn_seat_1");
    const started = receivedPayload(transcript, "game started");
    const players = wirePayloadList(started, WIRE_KEY.PLAYERS).map((player) =>
        player[WIRE_KEY.SEAT] === started[WIRE_KEY.SEAT]
            ? { ...player, [WIRE_KEY.CHARACTER]: SEATED_CHARACTER }
            : player,
    );
    mounted.connections[0].handlers.onOpen();
    mounted.connections[0].receiveAtServerPace(
        receivedThrough(transcript, "first draw").map((payload) =>
            payload === started ? { ...started, [WIRE_KEY.PLAYERS]: players } : payload,
        ),
    );
    return mounted;
}

/** A finger's tap as a browser delivers it: its press and release, then the click they make, with its click count. */
function fingerTap(host: HTMLElement, selector: string): void {
    const target = host.querySelector<HTMLElement>(`.game__play ${selector}`);
    if (target === null) {
        throw new Error(`nothing matches ${selector}`);
    }
    const finger = {
        bubbles: true,
        button: 0,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        pointerType: "touch",
    };
    target.dispatchEvent(new PointerEvent("pointerdown", finger));
    target.dispatchEvent(new PointerEvent("pointerup", finger));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
}

function stickerToggle(host: HTMLElement): HTMLButtonElement | null {
    return host.querySelector<HTMLButtonElement>(".game__play .sticker-picker__toggle");
}

function stickerPickerShown(host: HTMLElement): boolean {
    return host.querySelector(".game__play .sticker-picker__panel") !== null;
}

function tileArmed(host: HTMLElement): boolean {
    return host.querySelector(".game__play .hand-tile--armed") !== null;
}

function mousePress(target: HTMLElement | null): void {
    if (target?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))) {
        target.focus();
    }
    target?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
}

describe("mountGameView focus after a mouse", () => {
    it.each([
        ".play-switch--auto-win",
        ".sticker-picker__toggle",
        "button.nameplate",
        '.decision-controls__action[aria-label="Chii"]',
    ])("keeps the board's keys on the board after a mouse presses %s", async (selector) => {
        const { host } = mountInDocumentAtCallPrompt();
        const control = host.querySelector<HTMLElement>(`.game__play ${selector}`);
        expect(control).not.toBeNull();
        mousePress(control);
        await Promise.resolve();
        expect(document.activeElement).toBe(host.querySelector(".game__play .game-board"));
    });

    it("moves the focus into what a focused control opens: a call's first choice, a plate's sticker control", async () => {
        const { host } = mountInDocumentAtCallPrompt();
        const openers = ['.decision-controls__action[aria-label="Chii"]', "button.nameplate"];
        const reached: (string | undefined)[] = [];
        for (const opener of openers) {
            const control = host.querySelector<HTMLElement>(`.game__play ${opener}`);
            control?.focus();
            control?.click();
            await Promise.resolve();
            reached.push(document.activeElement?.className.split(" ")[0]);
        }
        expect(reached).toEqual(["decision-controls__action", "plate-menu__mute"]);
    });
});

describe("mountGameView stickers", () => {
    it("closes the smiley's picker on a tap outside that still lifts the tile and on Escape answering nothing, offers the seat's own set, then sends a sticker keeping the lift and waits out the cooldown", () => {
        const { clock, connections, host } = mountAtFirstDrawAsSeatedCharacter();
        const [{ sent }] = connections;
        const before = sent.length;

        fingerTap(host, ".sticker-picker__toggle");
        expect(stickerPickerShown(host)).toBe(true);
        fingerTap(host, ".hand-tile--selectable");
        expect(stickerPickerShown(host)).toBe(false);
        expect(tileArmed(host)).toBe(true);

        fingerTap(host, ".sticker-picker__toggle");
        const offered = [...host.querySelectorAll(".game__play .sticker-picker__sticker")].map(
            (button) => button.textContent,
        );
        expect(offered).toEqual(characterStickers(SEATED_CHARACTER));
        host.querySelector<HTMLElement>(".game__play .sticker-picker__sticker")?.focus();
        pressKey(host, ".sticker-picker__sticker", "Escape");
        expect(stickerPickerShown(host)).toBe(false);
        expect(document.activeElement).toBe(stickerToggle(host));
        expect(sent.slice(before)).toEqual([]);

        fingerTap(host, ".sticker-picker__toggle");
        fingerTap(host, ".sticker-picker__sticker");
        expect(tileArmed(host)).toBe(true);
        expect(stickerPickerShown(host)).toBe(false);
        expect(stickerToggle(host)?.disabled).toBe(true);
        expect(sent.slice(before)).toEqual([buildStickerMessage(1)]);

        clock.advanceTo(clock.elapsedNow() + STICKER_COOLDOWN_MS);
        expect(stickerToggle(host)?.disabled).toBe(false);
    });
});

function withoutHover(): void {
    const touch = matchMedia("(hover: none)");
    vi.spyOn(touch, "matches", "get").mockReturnValue(true);
    vi.spyOn(window, "matchMedia").mockReturnValue(touch);
    onTestFinished(() => {
        vi.restoreAllMocks();
    });
}

function doraInTheCentre(): void {
    document.documentElement.toggleAttribute("data-compass-dora", true);
    onTestFinished(() => document.documentElement.removeAttribute("data-compass-dora"));
}

describe("mountGameView wall hash", () => {
    it("opens the table's hash from the dora in the centre, leaving the score differences off, and gives the focus back on Escape", async () => {
        withoutHover();
        doraInTheCentre();
        const { host } = mountInDocumentAtCallPrompt();
        const { transcript } = loadSeatScenario("call_prompt_seat_1");
        const hash = receivedPayload(transcript, "dealt")[WIRE_KEY.WALL_HASH];
        assert(typeof hash === "string");
        const dora = host.querySelector<HTMLElement>(".game__play button.board-dora__tiles");
        dora?.focus();
        dora?.click();
        await Promise.resolve();

        expect(host.querySelector(".game__play .game-info")?.textContent).toContain(hash);
        expect(document.activeElement?.closest(".game-info")).not.toBeNull();
        expect(host.querySelector(".board-center")?.hasAttribute("data-diffs")).toBe(false);

        pressKey(host, ".game-info__close", "Escape");
        expect(host.querySelector(".game__play .game-info")).toBeNull();
        expect(document.activeElement).toBe(dora);
    });

    it("leaves a right-click on the dora to the board's shortcut", async () => {
        const { clock, connections, host } = mountInDocumentAtCallPrompt();
        await new Promise(requestAnimationFrame);
        clock.advanceTo(clock.elapsedNow() + 100);
        const before = connections[0].sent.length;
        const dora = host.querySelector(".game__play button.board-dora__tiles");
        const rightButton = {
            bubbles: true,
            button: 2,
            cancelable: true,
            isPrimary: true,
            pointerId: 1,
            pointerType: "mouse",
        };
        dora?.dispatchEvent(new PointerEvent("pointerdown", rightButton));
        dora?.dispatchEvent(new PointerEvent("pointerup", rightButton));

        expect(connections[0].sent.slice(before)).toEqual([buildPassAction(PROMPT_WAIT_ID)]);
    });
});
