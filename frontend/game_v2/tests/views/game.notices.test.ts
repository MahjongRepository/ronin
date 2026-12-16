import { type MockInstance, describe, expect, it, onTestFinished, vi } from "vitest";

import {
    FULL_TURN_TILE,
    mountInDocument,
    mountWithFakes,
    openFullTurn,
    press,
    riverTile,
    seeFirstDeal,
} from "#tests/fixtures/game-view";
import { WIRE_GAME_RECONNECTED, wireRoundEnd } from "#tests/fixtures/wire";
import { WIRE_KEY } from "@/shared/protocol";

function spriteNotice(host: HTMLElement): string | null | undefined {
    return host.querySelector(".game__play .board-notice--warning .board-notice__body")
        ?.textContent;
}

function statusLabel(host: HTMLElement): string | null | undefined {
    return host.querySelector(".game-menu__status-label")?.textContent;
}

function silenceConsoleErrors(): MockInstance<typeof console.error> {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => consoleError.mockRestore());
    return consoleError;
}

describe("mountGameView tile faces", () => {
    it("tells the player while the tile faces failed to load, with a reload, until a retry loads them", () => {
        const { connections, host, sink, tileSprite } = mountWithFakes();
        seeFirstDeal(connections[0]);

        const shown = (["retrying", "failed"] as const).map((status) => {
            tileSprite.moveTo(status);
            return spriteNotice(host);
        });
        press(host, ".board-notice__action");
        tileSprite.moveTo("ready");

        const notice = /^Tiles shown as text\s*Reload$/;
        expect(shown).toEqual([expect.stringMatching(notice), expect.stringMatching(notice)]);
        expect(sink.reload).toHaveBeenCalledOnce();
        expect(spriteNotice(host)).toBeUndefined();
    });

    it("shows the way to a larger table while the browser's bars are shown, and drops it as they collapse", () => {
        const { browserBars, connections, host } = mountWithFakes();
        seeFirstDeal(connections[0]);
        function barsNotice(): string | undefined {
            return host.querySelector(".game__play .board-notice--info .board-notice__body")
                ?.textContent;
        }

        browserBars.moveTo(true);
        const shown = barsNotice();
        browserBars.moveTo(false);

        expect(shown).toMatch(/^Swipe up to enlarge\s*$/);
        expect(barsNotice()).toBeUndefined();
    });

    it("enters full screen from the bars' notice inside the tap, where the browser can", () => {
        const { browserBars, connections, host } = mountWithFakes({ canEnterFullscreen: true });
        seeFirstDeal(connections[0]);

        browserBars.moveTo(true);
        host.querySelector<HTMLButtonElement>(".game__play .board-notice__action")?.click();

        expect(browserBars.enterFullscreen).toHaveBeenCalledOnce();
    });
});

describe("mountGameView failure boundary", () => {
    it("ends as failed, with its socket closed, when drawing the state a step left throws, its error on the console", () => {
        const consoleError = silenceConsoleErrors();
        const { connections, host, throwOnDraws } = mountWithFakes();
        seeFirstDeal(connections[0]);
        throwOnDraws(1);

        connections[0].handlers.onMessage(wireRoundEnd(null));

        expect([statusLabel(host), connections[0].disconnected]).toEqual([
            "Something went wrong",
            true,
        ]);
        expect(consoleError.mock.calls.map(([text]) => text)).toEqual(["The game page failed:"]);
    });

    it("ends as failed, with its socket closed and an unanswered sent discard back in the hand, when drawing a page command's view change throws", () => {
        silenceConsoleErrors();
        const { connections, host, throwOnDraws } = mountWithFakes();
        openFullTurn(connections[0]);
        press(host, `.board-local [data-tile-id="${FULL_TURN_TILE}"]`);
        const sentInRiver = riverTile(host, FULL_TURN_TILE);
        throwOnDraws(1);

        press(host, ".game-menu__toggle");

        expect([statusLabel(host), connections[0].disconnected]).toEqual([
            "Something went wrong",
            true,
        ]);
        expect(host.querySelector(".game__play .game-menu__panel")).toBeNull();
        expect([
            sentInRiver,
            riverTile(host, FULL_TURN_TILE),
            host.querySelectorAll(`.board-local [data-tile-id="${FULL_TURN_TILE}"]`).length,
        ]).toEqual([1, 0, 1]);
    });

    it("shows a bare notice with a reload, and nothing of the board, when even the failed state cannot be drawn", () => {
        const consoleError = silenceConsoleErrors();
        const { connections, host, sink, throwOnDraws } = mountWithFakes();
        seeFirstDeal(connections[0]);
        throwOnDraws(Number.POSITIVE_INFINITY);

        connections[0].handlers.onMessage(wireRoundEnd(null));
        host.querySelector<HTMLElement>(".game--broken button")?.click();

        expect([
            host.querySelector(".game--broken")?.textContent?.trim(),
            host.querySelector(".game-board"),
            connections[0].disconnected,
            vi.mocked(sink.reload).mock.calls.length,
        ]).toEqual([
            expect.stringMatching(/^The game page ran into an error\.\s*Reload$/),
            null,
            true,
            1,
        ]);
        expect(consoleError.mock.calls.map(([text]) => text)).toEqual([
            "The game page failed:",
            "The failed game page could not be drawn:",
        ]);
    });
});

describe("mountGameView view state", () => {
    it("closes the notices' sheet when a message takes its last notice away, so a later notice never reopens it", () => {
        const { connections, host, tileSprite } = mountWithFakes();
        seeFirstDeal(connections[0]);
        connections[0].handlers.onMessage({ [WIRE_KEY.EVENT_TYPE]: 999 });
        press(host, ".board-notice__more");
        const opened = host.querySelector(".game__play .notice-sheet") !== null;

        connections[0].handlers.onMessage(WIRE_GAME_RECONNECTED);
        const closed = host.querySelector(".game__play .notice-sheet");
        tileSprite.moveTo("failed");

        expect([opened, closed, host.querySelector(".game__play .notice-sheet")]).toEqual([
            true,
            null,
            null,
        ]);
        expect(spriteNotice(host)).toMatch(/^Tiles shown as text/);
    });
});

/** Let every render's queued focus settle, as the page would before the player's next key. */
function settleFocus(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

/** Close the open sheet by its Close or by Escape where the focus is. */
function closeSheet(host: HTMLElement, way: "Close" | "Escape"): void {
    if (way === "Close") {
        press(host, ".notice-sheet__close");
        return;
    }
    document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
    );
}

/** A turn with a notice the page cannot read, its sheet opened from its Show all: the host, the socket and the opener. */
async function openedSheet(): Promise<{
    connection: ReturnType<typeof mountInDocument>["connections"][number];
    host: HTMLElement;
    opener: Element | null;
}> {
    const { connections, host } = mountInDocument();
    const [connection] = connections;
    openFullTurn(connection);
    connection.handlers.onMessage({ [WIRE_KEY.EVENT_TYPE]: 999 });
    const opener = host.querySelector(".game__play .board-notice__more");
    press(host, ".board-notice__more");
    await settleFocus();
    return { connection, host, opener };
}

describe("mountGameView notices' sheet focus", () => {
    it.each(["Close", "Escape"] as const)(
        "gives the focus back to the Show all that opened the sheet on %s",
        async (way) => {
            const { host, opener } = await openedSheet();
            const onOpen = document.activeElement?.className;

            closeSheet(host, way);
            await settleFocus();

            expect([onOpen, host.querySelector(".game__play .notice-sheet")]).toEqual([
                "notice-sheet__close",
                null,
            ]);
            expect(document.activeElement).toBe(opener);
        },
    );

    it("gives the focus to the hand once its last notice takes the opener away", async () => {
        const { connection } = await openedSheet();

        connection.handlers.onMessage(WIRE_GAME_RECONNECTED);
        await settleFocus();

        expect(document.activeElement?.closest(".game__play .board-local .hand-tile")).toBe(
            document.activeElement,
        );
    });

    it("leaves a focus another control took as the sheet closed", async () => {
        const { host } = await openedSheet();
        const cog = host.querySelector<HTMLElement>(".game__play .game-menu__toggle");

        press(host, ".notice-sheet__close");
        cog?.focus();
        await settleFocus();

        expect(document.activeElement).toBe(cog);
    });
});
