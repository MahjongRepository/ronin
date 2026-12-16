import { type CharacterId, characterStickers } from "@ronin/shared/characters";
import { describe, expect, it } from "vitest";

import {
    type FakeOverrides,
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
import { WIRE_KEY, buildStickerMessage } from "@/shared/protocol";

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
            "An AI will play your seat.",
        );
        expect(rotateLeave(host).hidden).toBe(true);
        press(host, ".leave-confirm__stay");

        expect(host.querySelector(".game__play .leave-confirm")).toBeNull();
        expect(host.querySelector(".game__play .decision-controls__action")).not.toBeNull();
        expect(connections[0].disconnected).toBe(false);
        expect(sink.leaveToLobby).not.toHaveBeenCalled();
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
        const opened = [inertAreas(host), document.activeElement?.className];
        document.activeElement?.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
        );
        const closed = [
            inertAreas(host),
            host.querySelector(".game__play .leave-confirm"),
            document.activeElement === lobby,
            connections[0].disconnected,
        ];

        expect(opened).toEqual([[true, true], "leave-confirm__stay"]);
        expect(closed).toEqual([[false, false], null, true, false]);
    });
});

/**
 * Mount into the document and play the own turn scenario to its first draw, noting whether the opening screen held
 * the focus before the draw closed it.
 */
async function mountInDocumentThroughFirstDraw(): Promise<{
    host: HTMLElement;
    openingFocused: boolean;
}> {
    const { connections, host } = mountInDocument();
    const { transcript } = loadSeatScenario("own_turn_seat_1");
    const toOpening = receivedThrough(transcript, "game started").length + 1;
    const toDraw = receivedThrough(transcript, "first draw");
    connections[0].handlers.onOpen();
    toDraw.slice(0, toOpening).forEach((payload) => connections[0].handlers.onMessage(payload));
    await Promise.resolve();
    const openingFocused = document.activeElement?.closest(".seating") != null;
    toDraw.slice(toOpening).forEach((payload) => connections[0].handlers.onMessage(payload));
    return { host, openingFocused };
}

/** Press ArrowRight on the focused element, and say whether it moved the focus to a playable tile. */
function arrowReachesTile(): boolean {
    document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }),
    );
    return document.activeElement?.classList.contains("hand-tile--selectable") === true;
}

describe("mountGameView keyboard focus", () => {
    it("gives the board the focus the opening screen's OK loses on the first draw, and the arrows reach the hand from it or the cog", async () => {
        const { host, openingFocused } = await mountInDocumentThroughFirstDraw();

        const boardFocused = document.activeElement?.classList.contains("game-board");
        const fromBoard = arrowReachesTile();
        host.querySelector<HTMLElement>(".game__play .game-menu__toggle")?.focus();
        const fromCog = arrowReachesTile();

        expect([openingFocused, boardFocused, fromBoard, fromCog]).toEqual([
            true,
            true,
            true,
            true,
        ]);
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
    for (const payload of receivedThrough(transcript, "first draw")) {
        mounted.connections[0].handlers.onMessage(
            payload === started ? { ...started, [WIRE_KEY.PLAYERS]: players } : payload,
        );
    }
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

/** Open the smiley's picker with a finger, then tap a playable tile outside it: whether it closed and the tile lifted. */
function tapTileOutsideStickerPicker(host: HTMLElement): readonly unknown[] {
    fingerTap(host, ".sticker-picker__toggle");
    const opened = stickerPickerShown(host);
    fingerTap(host, ".hand-tile--selectable");
    return [
        opened,
        stickerPickerShown(host),
        host.querySelector(".game__play .hand-tile--armed") !== null,
    ];
}

/**
 * Open the smiley's picker with a finger and press Escape in it: the stickers it offered, whether it closed, and
 * whether the smiley has the focus back.
 */
function escapeStickerPicker(host: HTMLElement): readonly unknown[] {
    fingerTap(host, ".sticker-picker__toggle");
    const offered = [...host.querySelectorAll(".game__play .sticker-picker__sticker")].map(
        (button) => button.textContent,
    );
    pressKey(host, ".sticker-picker__sticker", "Escape");
    return [offered, stickerPickerShown(host), document.activeElement === stickerToggle(host)];
}

/** Send the picker's first sticker with a finger: whether a tile stays armed, the picker shows and the smiley is disabled. */
function sendFirstSticker(host: HTMLElement): readonly unknown[] {
    fingerTap(host, ".sticker-picker__toggle");
    fingerTap(host, ".sticker-picker__sticker");
    return [
        host.querySelector(".game__play .hand-tile--armed") !== null,
        stickerPickerShown(host),
        stickerToggle(host)?.disabled,
    ];
}

describe("mountGameView stickers", () => {
    it("closes the smiley's picker on a tap outside that still lifts the tile and on Escape answering nothing, offers the seat's own set, then sends a sticker keeping the lift and waits out the cooldown", () => {
        const { clock, connections, host } = mountAtFirstDrawAsSeatedCharacter();
        const [{ sent }] = connections;
        const before = sent.length;

        const outside = tapTileOutsideStickerPicker(host);
        const escaped = [...escapeStickerPicker(host), sent.slice(before)];
        const sending = [...sendFirstSticker(host), sent.slice(before)];
        clock.advanceTo(clock.elapsedNow() + STICKER_COOLDOWN_MS);

        expect([outside, escaped, sending, stickerToggle(host)?.disabled]).toEqual([
            [true, false, true],
            [characterStickers(SEATED_CHARACTER), false, true, []],
            [true, false, true, [buildStickerMessage(1)]],
            false,
        ]);
    });
});
