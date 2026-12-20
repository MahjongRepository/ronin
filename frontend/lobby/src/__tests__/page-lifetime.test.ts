import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { LobbySocket } from "@/lobby-socket";
import { bindToPageLifetime, bindToResume } from "@/page-lifetime";

class FakeWebSocket extends EventTarget {
    static instances: FakeWebSocket[] = [];
    close = vi.fn();

    constructor() {
        super();
        FakeWebSocket.instances.push(this);
    }
}

function openBoundSocket(statuses: string[]): FakeWebSocket {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const socket = new LobbySocket(vi.fn(), (status) => statuses.push(status));
    socket.connect("ws://test");
    onTestFinished(bindToPageLifetime({ release: () => socket.disconnect(), restore: vi.fn() }));
    const [ws] = FakeWebSocket.instances;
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
        onTestFinished(bindToPageLifetime({ release, restore }));

        showPage(false);
        window.dispatchEvent(new Event("pagehide"));
        expect([release.mock.calls.length, restore.mock.calls.length]).toEqual([1, 0]);

        showPage(true);
        expect([release.mock.calls.length, restore.mock.calls.length]).toEqual([1, 1]);
    });

    it("restores once when the user returns to the page after stopping the navigation", () => {
        const restore = vi.fn();
        onTestFinished(bindToPageLifetime({ release: vi.fn(), restore }));

        window.dispatchEvent(new Event("beforeunload"));
        expect(restore).not.toHaveBeenCalled();

        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("focus"));
        expect(restore).toHaveBeenCalledOnce();
    });

    it("leaves the restore to the back-forward cache once the navigation went through", () => {
        const restore = vi.fn();
        onTestFinished(bindToPageLifetime({ release: vi.fn(), restore }));

        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("pagehide"));
        window.dispatchEvent(new Event("focus"));
        expect(restore).not.toHaveBeenCalled();

        showPage(true);
        window.dispatchEvent(new Event("focus"));
        expect(restore).toHaveBeenCalledOnce();
    });

    it("stops releasing and restoring once unbound", () => {
        const release = vi.fn();
        const restore = vi.fn();
        const unbind = bindToPageLifetime({ release, restore });

        unbind();
        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("pagehide"));
        showPage(true);

        expect([release.mock.calls.length, restore.mock.calls.length]).toEqual([0, 0]);
    });
});

describe("bindToResume", () => {
    it("resumes a page that was hidden longer than the threshold, not one hidden for less", () => {
        vi.useFakeTimers();
        const resume = vi.fn();
        onTestFinished(bindToResume(resume, 20_000));

        hidePageFor(19_999);
        expect(resume).not.toHaveBeenCalled();

        hidePageFor(20_001);
        expect(resume).toHaveBeenCalledOnce();
    });

    it("leaves a page released by a stopped navigation to its one restore, even after a long time hidden", () => {
        vi.useFakeTimers();
        const restore = vi.fn();
        const resume = vi.fn();
        onTestFinished(bindToPageLifetime({ release: vi.fn(), restore }));
        onTestFinished(bindToResume(resume, 20_000));

        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("online"));
        hidePageFor(20_001);
        window.dispatchEvent(new Event("focus"));

        expect([restore.mock.calls.length, resume.mock.calls.length]).toEqual([1, 0]);
    });
});
