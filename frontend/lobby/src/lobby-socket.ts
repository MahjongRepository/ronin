import { reportBrowserError } from "@ronin/shared/browser-errors";

import { isRecord } from "@/api";
import { Heartbeat } from "@/heartbeat";

export type SocketStatus = "connected" | "disconnected" | "error";

const LEAVING_CLOSE_CODE = 1000;
const REPLACING_CLOSE_CODE = 4100;
/** How long a socket may take to open: on a dead link the browser itself waits for minutes. */
export const CONNECT_TIMEOUT_MS = 10_000;
/** How long an open socket's first message may take: a tournament's whole chat comes in one, slowly on a slow link. */
export const FIRST_MESSAGE_TIMEOUT_MS = 30_000;
export type MessageHandler = (message: Record<string, unknown>) => void;
export type StatusHandler = (status: SocketStatus) => void;
export type StallHandler = (stalled: boolean) => void;

function parseMessage(data: string): Record<string, unknown> | null {
    let message: unknown = null;
    try {
        message = JSON.parse(data);
    } catch (error: unknown) {
        console.error("socket message not parsed", error);
        reportBrowserError("socket_message_invalid", "not JSON");
        return null;
    }
    if (!isRecord(message)) {
        console.error("socket message invalid", message);
        reportBrowserError("socket_message_invalid", "not an object");
        return null;
    }
    return message;
}

export class LobbySocket {
    private ws: WebSocket | null = null;
    private onMessage: MessageHandler;
    private onStatusChange: StatusHandler;
    private readonly heartbeat: Heartbeat;
    private arrivalTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(onMessage: MessageHandler, onStatusChange: StatusHandler, onStall: StallHandler) {
        this.onMessage = onMessage;
        this.onStatusChange = onStatusChange;
        this.heartbeat = new Heartbeat({
            onLost: () => this.giveUp(),
            onStall,
            ping: () => this.send({ type: "ping" }),
        });
    }

    connect(url: string): void {
        this.dropSocket(REPLACING_CLOSE_CODE);
        const ws = new WebSocket(url);
        this.ws = ws;
        this.giveUpAfter(CONNECT_TIMEOUT_MS);
        let failed = false;
        let heard = false;

        ws.addEventListener("open", () => {
            if (this.ws !== ws) {
                return;
            }
            this.giveUpAfter(FIRST_MESSAGE_TIMEOUT_MS);
            this.onStatusChange("connected");
        });

        ws.addEventListener("message", (event) => {
            if (this.ws !== ws) {
                return;
            }
            if (!heard) {
                heard = true;
                this.stopWatching();
                this.heartbeat.start();
            }
            if (typeof event.data === "string") {
                const message = parseMessage(event.data);
                if (message?.type === "pong") {
                    this.heartbeat.takeAnswer();
                } else if (message !== null) {
                    this.onMessage(message);
                }
            }
        });

        ws.addEventListener("close", () => {
            if (this.ws !== ws) {
                return;
            }
            this.ws = null;
            this.stopWatching();
            if (!failed) {
                this.onStatusChange("disconnected");
            }
        });

        ws.addEventListener("error", () => {
            if (this.ws !== ws) {
                return;
            }
            failed = true;
            this.stopWatching();
            this.onStatusChange("error");
        });
    }

    isOpen(): boolean {
        return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
    }

    send(message: Record<string, unknown>): boolean {
        if (!this.ws || !this.isOpen()) {
            return false;
        }
        this.ws.send(JSON.stringify(message));
        return true;
    }

    disconnect(): void {
        this.dropSocket(LEAVING_CLOSE_CODE);
    }

    /** The close holds the seat, as a replaced socket's does, should it still reach the server. */
    private giveUp(): void {
        this.dropSocket(REPLACING_CLOSE_CODE);
        this.onStatusChange("disconnected");
    }

    private giveUpAfter(ms: number): void {
        this.stopWatching();
        this.arrivalTimer = setTimeout(() => this.giveUp(), ms);
    }

    private stopWatching(): void {
        this.heartbeat.stop();
        if (this.arrivalTimer !== null) {
            clearTimeout(this.arrivalTimer);
            this.arrivalTimer = null;
        }
    }

    private dropSocket(code: number): void {
        this.stopWatching();
        if (this.ws) {
            this.ws.close(code);
            this.ws = null;
        }
    }
}
