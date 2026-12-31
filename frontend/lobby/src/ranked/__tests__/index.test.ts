import { type MountedView } from "@ronin/shared/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWebSocket, hidePageFor, loseConnection } from "@/__tests__/test-helpers";
import { RESUME_AFTER_HIDDEN_MS } from "@/page-lifetime";
import { mountRankedView } from "@/ranked";
import { type LastTable, lastTableStore } from "@/room/last-table";
import { STANDARD_TABLE } from "@/table-settings";

const LONGER_THAN_ANY_RETRY_MS = 60_000;

const LAST_TABLE: LastTable = { bots: { easy: 1, medium: 2 }, table: STANDARD_TABLE };

const WAITING_ALONE = {
    bots_available: true,
    game_type: "hanchan",
    seats: 4,
    seconds_left: 47,
    type: "ranked_queue",
    waiting: 1,
};

let host = document.createElement("main");
let mounted: MountedView | null = null;

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
    host = document.createElement("main");
    document.body.append(host);
    mounted = mountRankedView(host, "hanchan", { navigate: vi.fn() });
    FakeWebSocket.latest?.open();
});

afterEach(() => {
    mounted?.unmount();
    FakeWebSocket.latest = null;
    document.body.replaceChildren();
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, "");
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("the ranked waiting page", () => {
    it("hands over to the started game in place of itself and leaves Last table as it was", async () => {
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        lastTableStore.save(LAST_TABLE);
        FakeWebSocket.latest?.receive(WAITING_ALONE);

        host.querySelector<HTMLButtonElement>(
            ".ranked-wait-answers button:not(.secondary)",
        )?.click();
        expect(host.querySelectorAll(".ranked-wait-answers button:not([disabled])")).toHaveLength(
            0,
        );

        FakeWebSocket.latest?.receive({
            game_client_url: "/play",
            game_id: "game-1",
            game_ticket: "ticket-1",
            seat_version: 0,
            type: "game_starting",
            ws_url: "ws://game/ws/game-1",
        });
        await vi.advanceTimersByTimeAsync(0);

        expect(replace).toHaveBeenCalledExactlyOnceWith("/play/game-1");
        expect(lastTableStore.load()).toEqual(LAST_TABLE);
    });

    it("keeps its place through a long hide or a returned network, and comes back at once when the socket is gone", () => {
        FakeWebSocket.latest?.receive(WAITING_ALONE);
        const waiting = FakeWebSocket.latest;

        hidePageFor(RESUME_AFTER_HIDDEN_MS + 1);
        window.dispatchEvent(new Event("online"));

        expect(FakeWebSocket.latest).toBe(waiting);
        expect(waiting?.close).not.toHaveBeenCalled();

        loseConnection();
        window.dispatchEvent(new Event("online"));

        expect(FakeWebSocket.latest).not.toBe(waiting);
    });

    it("stays out of the queue after a refused start until the player waits again", () => {
        FakeWebSocket.latest?.receive(WAITING_ALONE);
        FakeWebSocket.latest?.receive({ message: "game_server_full", type: "error" });
        const refused = loseConnection();
        vi.advanceTimersByTime(LONGER_THAN_ANY_RETRY_MS);
        window.dispatchEvent(new Event("online"));

        expect(FakeWebSocket.latest).toBe(refused);

        host.querySelector<HTMLButtonElement>(".ranked-wait-actions button")?.click();

        expect(FakeWebSocket.latest).not.toBe(refused);
    });

    it("leaves for the lobby instead of the queue when Back reaches the entry Settings left behind", () => {
        mounted?.unmount();
        FakeWebSocket.latest = null;
        class BackForwardLoad {
            readonly type = "back_forward";
        }
        vi.stubGlobal("PerformanceNavigationTiming", BackForwardLoad);
        vi.stubGlobal("performance", { getEntriesByType: () => [new BackForwardLoad()] });
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        window.history.replaceState({ settingsDialog: { id: "1", open: false } }, "");

        mounted = mountRankedView(host, "hanchan", { navigate: vi.fn() });

        expect(FakeWebSocket.latest).toBeNull();
        expect(replace).toHaveBeenCalledExactlyOnceWith("/");
    });
});
