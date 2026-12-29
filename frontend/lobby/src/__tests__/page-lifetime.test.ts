import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { LobbySocket } from "@/lobby-socket";
import {
    type PageBinding,
    type PageLifetime,
    RESUME_AFTER_HIDDEN_MS,
    STOPPED_NAVIGATION_GRACE_MS,
    bindToPageLifetime,
} from "@/page-lifetime";

class FakeWebSocket extends EventTarget {
    static instances: FakeWebSocket[] = [];
    close = vi.fn();

    constructor() {
        super();
        FakeWebSocket.instances.push(this);
    }
}

function bindPage(lifetime: Partial<PageLifetime>): PageBinding {
    const binding = bindToPageLifetime({
        release: vi.fn(),
        restore: vi.fn(),
        resume: vi.fn(),
        ...lifetime,
    });
    onTestFinished(binding.unbind);
    return binding;
}

function openBoundSocket(statuses: string[]): FakeWebSocket {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const socket = new LobbySocket(vi.fn(), (status) => statuses.push(status), vi.fn());
    socket.connect("ws://test");
    bindPage({ release: () => socket.disconnect() });
    const [ws] = FakeWebSocket.instances;
    if (ws === undefined) {
        throw new Error("no socket was opened");
    }
    return ws;
}

function showPage(persisted: boolean): void {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
}

function hidePageFor(ms: number): void {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    vi.advanceTimersByTime(ms);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("bindToPageLifetime", () => {
    it("releases the socket once a navigation starts, so the browser aborting it for that navigation reports no lost connection", () => {
        const statuses: string[] = [];
        const ws = openBoundSocket(statuses);

        window.dispatchEvent(new Event("beforeunload"));
        ws.dispatchEvent(new Event("error"));
        ws.dispatchEvent(new Event("close"));

        expect(ws.close).toHaveBeenCalledWith(1000);
        expect(statuses).toEqual([]);
    });

    it("releases when the page is hidden and restores only when the back-forward cache brings it back", () => {
        const release = vi.fn();
        const restore = vi.fn();
        bindPage({ release, restore });

        showPage(false);
        window.dispatchEvent(new Event("pagehide"));
        expect([release.mock.calls.length, restore.mock.calls.length]).toEqual([1, 0]);

        showPage(true);
        expect([release.mock.calls.length, restore.mock.calls.length]).toEqual([1, 1]);
    });

    it("restores once, after the grace period, when the user returns to the page after stopping the navigation", () => {
        vi.useFakeTimers();
        const restore = vi.fn();
        bindPage({ restore });

        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS - 1);
        window.dispatchEvent(new Event("focus"));
        expect(restore).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        expect(restore).toHaveBeenCalledOnce();

        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS);
        expect(restore).toHaveBeenCalledOnce();
    });

    it("leaves the restore to the back-forward cache when the navigation goes through after a focus", () => {
        vi.useFakeTimers();
        const restore = vi.fn();
        bindPage({ restore });

        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("pagehide"));
        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS);
        expect(restore).not.toHaveBeenCalled();

        showPage(true);
        expect(restore).toHaveBeenCalledOnce();

        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS);
        expect(restore).toHaveBeenCalledOnce();
    });

    it("stops releasing and restoring once unbound", () => {
        const release = vi.fn();
        const restore = vi.fn();
        const { unbind } = bindPage({ release, restore });

        unbind();
        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("pagehide"));
        showPage(true);

        expect([release.mock.calls.length, restore.mock.calls.length]).toEqual([0, 0]);
    });

    it("resumes a page that was hidden longer than the threshold, not one hidden for less", () => {
        vi.useFakeTimers();
        const resume = vi.fn();
        bindPage({ resume });

        hidePageFor(RESUME_AFTER_HIDDEN_MS - 1);
        expect(resume).not.toHaveBeenCalled();

        hidePageFor(RESUME_AFTER_HIDDEN_MS + 1);
        expect(resume).toHaveBeenCalledOnce();
    });

    it("leaves a page released by a stopped navigation to its one restore, once it is visible again", () => {
        vi.useFakeTimers();
        const restore = vi.fn();
        const resume = vi.fn();
        bindPage({ restore, resume });

        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("focus"));
        hidePageFor(RESUME_AFTER_HIDDEN_MS + 1);
        expect([restore.mock.calls.length, resume.mock.calls.length]).toEqual([0, 0]);

        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS);
        expect([restore.mock.calls.length, resume.mock.calls.length]).toEqual([1, 0]);
    });
});
