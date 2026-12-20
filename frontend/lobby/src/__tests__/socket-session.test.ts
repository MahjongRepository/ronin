import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWebSocket, buildSession, loseConnection } from "@/__tests__/test-helpers";
import { STOPPED_NAVIGATION_GRACE_MS } from "@/page-lifetime";
import { RECONNECT_FIRST_DELAY_MS } from "@/socket-session";

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
    FakeWebSocket.latest = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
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
