import { describe, expect, it, vi } from "vitest";

import {
    JOIN,
    mountWithFakes,
    press,
    seeFirstDeal,
    seeGameStart,
    waitingNotices,
} from "#tests/fixtures/game-view";
import { GAME_ID, HANDOFF } from "#tests/fixtures/scenario";
import { WIRE_ROUND_STARTED, wireStartConfirmSnapshot } from "#tests/fixtures/wire";
import { type HandoffRecovery } from "@/shared/api";

/** A lobby answer the test settles by hand, keeping the signal the view asked with. */
class PendingLookup {
    signal: AbortSignal | null = null;
    private resolve: (recovery: HandoffRecovery) => void = () => {};
    private readonly answer = new Promise<HandoffRecovery>((done) => {
        this.resolve = done;
    });

    readonly recoverHandoff = (signal: AbortSignal): Promise<HandoffRecovery> => {
        this.signal = signal;
        return this.answer;
    };

    async settle(recovery: HandoffRecovery): Promise<void> {
        this.resolve(recovery);
        await this.answer;
        await Promise.resolve();
    }
}

const OTHER_HANDOFF = {
    claimId: "claim-2",
    gameTicket: "ticket-2",
    seatVersion: 1,
    wsUrl: "ws://game/ws/g2",
} as const;

/** Let a lookup the view started settle and its answer reach the dispatcher. */
async function settleLookup(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe("mountGameView waiting screen", () => {
    it("shows no board before the first deal, only the waiting screen with a notice's action, and the deal brings the board in", () => {
        const { connections, host, sink, tileSprite } = mountWithFakes();
        connections[0].handlers.onOpen();
        seeGameStart(connections[0]);
        tileSprite.moveTo("failed");
        const waiting = [
            host.querySelector(".game--loading") instanceof HTMLElement,
            host.querySelector(".game__play .game-board"),
            waitingNotices(host),
        ];
        press(host, ".waiting-screen__action");

        connections[0].handlers.onMessage(WIRE_ROUND_STARTED);

        expect(waiting).toEqual([true, null, ["Tile images did not load; tiles show their names"]]);
        expect(sink.reload).toHaveBeenCalledOnce();
        expect([
            host.querySelector(".game--loading"),
            host.querySelector(".game__play .waiting-screen"),
            host.querySelector(".game__play .game-board") instanceof HTMLElement,
        ]).toEqual([null, null, true]);
    });
});

describe("mountGameView loader's minimum showing", () => {
    it("keeps a game start's board under a loader shown just before the first deal until it has shown 200 ms", () => {
        const { clock, connections, host } = mountWithFakes({ pageLoaderShownMs: 50 });
        seeFirstDeal(connections[0]);
        const held = [
            host.querySelector(".game--loading") !== null,
            host.querySelector(".game__play .game-board"),
        ];
        clock.advanceTo(149);
        const stillHeld = host.querySelector(".game__play .game-board");

        clock.advanceTo(150);

        expect([...held, stillHeld]).toEqual([true, null, null]);
        expect(host.querySelector(".game__play .game-board")).toBeInstanceOf(HTMLElement);
    });

    it("shows a snapshot of the game's start at once under a loader shown a moment ago, its start confirm already running", () => {
        const { connections, host } = mountWithFakes({ pageLoaderShownMs: 100 });
        connections[0].handlers.onOpen();

        connections[0].handlers.onMessage(wireStartConfirmSnapshot(true, 1, 9));

        expect([
            host.querySelector(".game--loading"),
            host.querySelector(".game__play .game-board") instanceof HTMLElement,
        ]).toEqual([null, true]);
    });

    it("drops the hold and shows why at once when a terminal close ends the session under it", () => {
        const { connections, host } = mountWithFakes({ pageLoaderShownMs: 100 });
        seeFirstDeal(connections[0]);

        connections[0].handlers.onClose(4002, "replaced_by_new_connection");

        expect([
            host.querySelector(".game--loading"),
            host.querySelector(".game__play .failure-panel") instanceof HTMLElement,
        ]).toEqual([null, true]);
    });
});

describe("mountGameView handoff recovery", () => {
    it("asks the lobby when the tab holds no handoff, keeps the one it finds and joins with it", async () => {
        const lobby = new PendingLookup();
        const { connections, host, sink } = mountWithFakes({
            handoff: null,
            recoverHandoff: lobby.recoverHandoff,
        });
        expect(connections).toHaveLength(0);
        expect(waitingNotices(host)).toEqual(["Finding your game…"]);

        await lobby.settle({
            gameClientUrl: "/play",
            gameId: GAME_ID,
            handoff: HANDOFF,
            kind: "found",
        });
        connections[0].handlers.onOpen();

        expect(sink.storeHandoff).toHaveBeenCalledExactlyOnceWith(GAME_ID, HANDOFF);
        expect(connections[0].url).toBe(HANDOFF.wsUrl);
        expect(connections[0].sent).toEqual([JOIN]);
    });

    it("goes to the lobby when the player plays no game", async () => {
        const lobby = new PendingLookup();
        const { sink } = mountWithFakes({ handoff: null, recoverHandoff: lobby.recoverHandoff });

        await lobby.settle({ kind: "missing" });

        expect(sink.leaveToLobby).toHaveBeenCalledOnce();
    });

    it("goes to the page of the game the player plays when it is another one", async () => {
        const lobby = new PendingLookup();
        const { connections, sink } = mountWithFakes({
            handoff: null,
            recoverHandoff: lobby.recoverHandoff,
        });

        await lobby.settle({
            gameClientUrl: "/play",
            gameId: "g2",
            handoff: OTHER_HANDOFF,
            kind: "found",
        });

        expect(sink.storeHandoff).toHaveBeenCalledExactlyOnceWith("g2", OTHER_HANDOFF);
        expect(sink.openGame).toHaveBeenCalledExactlyOnceWith("g2", "/play");
        expect(connections).toHaveLength(0);
        expect(sink.leaveToLobby).not.toHaveBeenCalled();
    });

    it("asks the lobby once more after a failed lookup, then stays on the page with a reload", async () => {
        const recoverHandoff = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
        const { clock, host, sink } = mountWithFakes({ handoff: null, recoverHandoff });
        await settleLookup();
        expect(waitingNotices(host)).toEqual(["Finding your game…"]);

        clock.advanceTo(2000);
        await settleLookup();

        expect(recoverHandoff).toHaveBeenCalledTimes(2);
        expect(host.querySelector(".game__play .failure-panel__title")?.textContent).toBe(
            "Can't reach the lobby",
        );
        press(host, ".failure-panel__reload");
        expect(sink.reload).toHaveBeenCalledOnce();
    });

    it("cancels the lookup on dispose and drops its late answer", async () => {
        const lobby = new PendingLookup();
        const { connections, dispose, sink } = mountWithFakes({
            handoff: null,
            recoverHandoff: lobby.recoverHandoff,
        });

        dispose();
        await lobby.settle({
            gameClientUrl: "/play",
            gameId: GAME_ID,
            handoff: HANDOFF,
            kind: "found",
        });

        expect(lobby.signal?.aborted).toBe(true);
        expect(connections).toHaveLength(0);
        expect(sink.storeHandoff).not.toHaveBeenCalled();
    });
});
