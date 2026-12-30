import { onTestFinished, vi } from "vitest";

import { type SocketPage, SocketSession } from "@/socket-session";

const PING = '{"type":"ping"}';

export class FakeWebSocket extends EventTarget {
    static latest: FakeWebSocket | null = null;
    answersPings = true;
    close = vi.fn();
    send = vi.fn((data: string) => {
        if (this.answersPings && data === PING) {
            this.receive({ type: "pong" });
        }
    });

    readonly url: string;

    constructor(url: string) {
        super();
        this.url = url;
        FakeWebSocket.latest = this;
    }

    open(): void {
        this.dispatchEvent(new Event("open"));
    }

    receive(message: Record<string, unknown>): void {
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
}

export function loseConnection(): FakeWebSocket | null {
    const lost = FakeWebSocket.latest;
    lost?.dispatchEvent(new Event("close"));
    return lost;
}

export function hidePageFor(ms: number): void {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    vi.advanceTimersByTime(ms);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

export function buildSession(page: Partial<SocketPage> = {}): SocketSession {
    const session = new SocketSession("ws://test", {
        hasEnded: () => false,
        onMessage: vi.fn(),
        onStatus: vi.fn(),
        restore: vi.fn(),
        ...page,
    });
    onTestFinished(() => session.close());
    return session;
}

export function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}
