import { type MockInstance, describe, expect, it, onTestFinished, vi } from "vitest";

import {
    FULL_TURN_TILE,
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
