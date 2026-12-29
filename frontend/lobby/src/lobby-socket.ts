import { isRecord } from "@/api";
import { Heartbeat } from "@/heartbeat";

export type SocketStatus = "connected" | "disconnected" | "error";

const LEAVING_CLOSE_CODE = 1000;
const REPLACING_CLOSE_CODE = 4100;
/** How long a socket may take to open: on a dead link the browser itself waits for minutes. */
export const CONNECT_TIMEOUT_MS = 10_000;
export type MessageHandler = (message: Record<string, unknown>) => void;
export type StatusHandler = (status: SocketStatus) => void;
export type StallHandler = (stalled: boolean) => void;

function parseMessage(data: string): Record<string, unknown> | null {
    let message: unknown = null;
    try {
        message = JSON.parse(data);
    } catch (error: unknown) {
        console.error("socket message not parsed", error);
        return null;
    }
    if (!isRecord(message)) {
        console.error("socket message invalid", message);
        return null;
    }
    return message;
}

export class LobbySocket {
    private ws: WebSocket | null = null;
    private onMessage: MessageHandler;
    private onStatusChange: StatusHandler;
    private readonly heartbeat: Heartbeat;
    private connectTimer: ReturnType<typeof setTimeout> | null = null;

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
        this.connectTimer = setTimeout(() => this.giveUp(), CONNECT_TIMEOUT_MS);
        let failed = false;

        ws.addEventListener("open", () => {
            if (this.ws !== ws) {
                return;
            }
            this.stopWatching();
            this.heartbeat.start();
            this.onStatusChange("connected");
        });

        ws.addEventListener("message", (event) => {
            if (this.ws !== ws) {
                return;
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

    send(message: Record<string, unknown>): boolean {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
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

    private stopWatching(): void {
        this.heartbeat.stop();
        if (this.connectTimer !== null) {
            clearTimeout(this.connectTimer);
            this.connectTimer = null;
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
