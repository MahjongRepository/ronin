import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWebSocket, buildSession, loseConnection } from "@/__tests__/test-helpers";
import { GIVE_UP_MS, PING_INTERVAL_MS, STALL_NOTICE_MS } from "@/heartbeat";
import { openLobbyDialog } from "@/lobby-dialog";
import { CONNECT_TIMEOUT_MS, FIRST_MESSAGE_TIMEOUT_MS } from "@/lobby-socket";
import { STOPPED_NAVIGATION_GRACE_MS } from "@/page-lifetime";
import { LOST_NOTICE_MS, RECONNECT_FIRST_DELAY_MS } from "@/socket-session";

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
    FakeWebSocket.latest = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function openedSocket(): FakeWebSocket {
    const ws = FakeWebSocket.latest;
    if (ws === null) {
        throw new Error("no socket was opened");
    }
    ws.open();
    ws.receive({ type: "joined" });
    return ws;
}

function shownNotice(): string | null {
    return document.querySelector(".connection-notice")?.textContent ?? null;
}

describe("SocketSession on a bad network", () => {
    it("tells of a server that stops answering, then reconnects holding the seat, until it is back", () => {
        buildSession().connect();
        const hung = openedSocket();
        hung.answersPings = false;

        vi.advanceTimersByTime(PING_INTERVAL_MS + STALL_NOTICE_MS);
        expect(shownNotice()).toBe("Connection interrupted");
        expect(hung.close).not.toHaveBeenCalled();

        vi.advanceTimersByTime(GIVE_UP_MS - STALL_NOTICE_MS);
        expect(hung.close).toHaveBeenCalledExactlyOnceWith(4100);
        expect(shownNotice()).toBe("Connection lost. Reconnecting…");

        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);
        expect(openedSocket()).not.toBe(hung);
        expect(shownNotice()).toBeNull();
    });

    it("keeps a slow link that answers every ping late, its notice steady until an answer in time", () => {
        buildSession().connect();
        const slow = openedSocket();
        slow.answersPings = false;
        vi.advanceTimersByTime(PING_INTERVAL_MS + STALL_NOTICE_MS + 1);

        const notices = Array.from({ length: 5 }, () => {
            slow.receive({ type: "pong" });
            vi.advanceTimersByTime(GIVE_UP_MS - 1);
            return shownNotice();
        });
        expect(new Set(notices)).toEqual(new Set(["Connection interrupted"]));
        expect(slow.close).not.toHaveBeenCalled();

        slow.answersPings = true;
        slow.receive({ type: "pong" });
        expect(shownNotice()).toBeNull();
    });

    it("gives up a socket that never opens and tries another, saying so", () => {
        buildSession().connect();
        const stuck = FakeWebSocket.latest;

        vi.advanceTimersByTime(LOST_NOTICE_MS);
        expect(shownNotice()).toBe("Connection lost. Reconnecting…");

        vi.advanceTimersByTime(CONNECT_TIMEOUT_MS - LOST_NOTICE_MS + RECONNECT_FIRST_DELAY_MS);
        expect(FakeWebSocket.latest).not.toBe(stuck);
    });

    it("excuses one late timer after a sleep, then gives up a server that stays silent", () => {
        buildSession().connect();
        const hung = openedSocket();
        hung.answersPings = false;
        vi.advanceTimersByTime(PING_INTERVAL_MS + STALL_NOTICE_MS);
        let sleptMs = 0;
        const now = performance.now.bind(performance);
        vi.spyOn(performance, "now").mockImplementation(() => now() + sleptMs);

        sleptMs += 60_000;
        vi.advanceTimersByTime(GIVE_UP_MS - STALL_NOTICE_MS);
        expect(hung.close).not.toHaveBeenCalled();
        expect(hung.send).toHaveBeenCalledTimes(2);

        sleptMs += 60_000;
        vi.advanceTimersByTime(GIVE_UP_MS);
        expect(hung.close).toHaveBeenCalledExactlyOnceWith(4100);
    });

    it("gives a slow first message longer than a ping's answer, and says meanwhile that there is no connection", () => {
        buildSession().connect();
        const slow = FakeWebSocket.latest;
        slow?.open();

        vi.advanceTimersByTime(FIRST_MESSAGE_TIMEOUT_MS - 1);
        expect(slow?.close).not.toHaveBeenCalled();
        expect(shownNotice()).toBe("Connection lost. Reconnecting…");

        slow?.receive({ type: "history" });
        vi.advanceTimersByTime(PING_INTERVAL_MS);
        expect(slow?.close).not.toHaveBeenCalled();
        expect(shownNotice()).toBeNull();
    });

    it("tells of sockets that open and drop before a word from the server, also over a dialog opened meanwhile", () => {
        buildSession().connect();
        openedSocket();
        loseConnection();
        for (let drops = 0; drops < 3; drops += 1) {
            vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS * 2 ** drops);
            FakeWebSocket.latest?.open();
            loseConnection();
        }
        expect(shownNotice()).toBe("Connection lost. Reconnecting…");

        const dialog = openLobbyDialog({ draw: vi.fn(), onClose: vi.fn() });
        expect(dialog.querySelector(".connection-notice")).not.toBeNull();
        dialog.close();
        expect(shownNotice()).toBe("Connection lost. Reconnecting…");
    });

    it("shows nothing for a drop that is back at once, nor once the page is closed", () => {
        const session = buildSession();
        session.connect();
        openedSocket();
        loseConnection();
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);
        openedSocket();
        vi.advanceTimersByTime(LOST_NOTICE_MS);
        expect(shownNotice()).toBeNull();

        loseConnection();
        session.close();
        vi.advanceTimersByTime(LOST_NOTICE_MS);
        expect(shownNotice()).toBeNull();
    });
});

describe("SocketSession", () => {
    it("opens no socket after the page is left while a reconnect is pending", () => {
        buildSession().connect();
        const dropped = loseConnection();

        window.dispatchEvent(new Event("pagehide"));
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);

        expect(FakeWebSocket.latest).toBe(dropped);
    });

    it("opens one socket at once when the network returns before the first join, dropping the pending delay", () => {
        buildSession().connect();
        const dropped = loseConnection();

        window.dispatchEvent(new Event("online"));
        const replacing = FakeWebSocket.latest;
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);

        expect(replacing).not.toBe(dropped);
        expect(FakeWebSocket.latest).toBe(replacing);
    });

    it("comes back as the page it was, but joins anew when the player reopens it", () => {
        const session = buildSession({ restore: () => session.rejoin() });
        session.connect();
        const page = FakeWebSocket.latest?.url;
        loseConnection();
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);
        expect(FakeWebSocket.latest?.url).toBe(page);

        session.confirmJoin();
        loseConnection();
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);
        expect(FakeWebSocket.latest?.url).toBe(`${page}&returning`);

        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS);
        expect(FakeWebSocket.latest?.url).toBe(`${page}&returning`);

        window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
        expect(FakeWebSocket.latest?.url).toBe(page);

        session.confirmJoin();
        session.connect();
        expect(FakeWebSocket.latest?.url).toBe(page);
    });

    it("counts as back on the page once reopened by hand after a stopped navigation", () => {
        const restore = vi.fn();
        const session = buildSession({ restore });
        session.connect();
        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("focus"));

        session.connect();
        const reopened = FakeWebSocket.latest;
        window.dispatchEvent(new Event("online"));
        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS);

        expect(FakeWebSocket.latest).not.toBe(reopened);
        expect(restore).not.toHaveBeenCalled();
    });
});
