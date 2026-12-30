import { showConnectionProblem } from "@/connection-notice";
import { LobbySocket, type MessageHandler, type SocketStatus } from "@/lobby-socket";
import { type PageBinding, bindToPageLifetime } from "@/page-lifetime";

export const RECONNECT_FIRST_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 15_000;
export const MAX_RECONNECT_ATTEMPTS = 24;
/** How long the page may be without a connection before it says so, so a quick reconnect shows nothing. */
export const LOST_NOTICE_MS = 3000;

export type SessionStatus = "connecting" | "connected" | "retrying" | "disconnected";
export type ConnectionStatus = Exclude<SessionStatus, "retrying">;

export interface SocketPage {
    readonly hasEnded: () => boolean;
    readonly keepsOpenSocketOnResume?: boolean;
    /** The first message of each socket: only it shows that the server is back, since an open alone may lead nowhere. */
    readonly onFirstMessage?: () => void;
    readonly onMessage: MessageHandler;
    readonly onStatus: (status: SessionStatus, attempts: number) => void;
    /** Back on a page that gave its place up as it was left: rejoin, unless the page has ended. */
    readonly restore: () => void;
}

function newPageId(): string {
    return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

export class SocketSession {
    private attempts = 0;
    private hasJoined = false;
    private isHeard = false;
    private joinRetryPending = false;
    private lostNoticeTimer: ReturnType<typeof setTimeout> | null = null;
    private stalled = false;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly binding: PageBinding;
    private readonly page: SocketPage;
    private readonly pageId = newPageId();
    private readonly socket: LobbySocket;
    private readonly url: string;

    constructor(url: string, page: SocketPage) {
        this.url = url;
        this.page = page;
        this.socket = new LobbySocket(
            (message) => this.takeMessage(message),
            (status) => this.onSocketStatus(status),
            (stalled) => this.showStall(stalled),
        );
        this.binding = bindToPageLifetime({
            release: () => this.release(),
            restore: (cause) => {
                if (cause === "reopened") {
                    this.hasJoined = false;
                }
                page.restore();
            },
            resume: () => this.resume(),
        });
    }

    /** Join as the player's own choice, so this page takes the place over from any other page of theirs. */
    connect(): void {
        this.hasJoined = false;
        this.rejoin();
    }

    /** Join again without the player having asked for it, so a newer page of theirs keeps the place. */
    rejoin(): void {
        this.cancelRetry();
        this.attempts = 0;
        this.binding.stay();
        this.openSocket();
    }

    retryJoinAfter(delayMs: number): void {
        this.openSocketAfter(delayMs);
        this.joinRetryPending = true;
    }

    /** The server gave this page its place: the retry delays start over, and from now on it only comes back to it. */
    confirmJoin(): void {
        this.attempts = 0;
        this.hasJoined = true;
    }

    cancelRetry(): void {
        if (this.retryTimer !== null) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        this.joinRetryPending = false;
    }

    send(message: Record<string, unknown>): boolean {
        return this.socket.send(message);
    }

    release(): void {
        this.cancelRetry();
        this.clearNotice();
        this.socket.disconnect();
    }

    close(): void {
        this.release();
        this.binding.unbind();
    }

    private resume(): void {
        const keepsSocket = this.page.keepsOpenSocketOnResume === true && this.socket.isOpen();
        if (!keepsSocket && !this.page.hasEnded() && !this.joinRetryPending) {
            this.rejoin();
        }
    }

    private takeMessage(message: Record<string, unknown>): void {
        if (!this.isHeard) {
            this.isHeard = true;
            this.clearNotice();
            this.page.onFirstMessage?.();
        }
        this.page.onMessage(message);
    }

    private showStall(stalled: boolean): void {
        this.stalled = stalled;
        showConnectionProblem(stalled ? "interrupted" : null);
    }

    private clearNotice(): void {
        if (this.lostNoticeTimer !== null) {
            clearTimeout(this.lostNoticeTimer);
            this.lostNoticeTimer = null;
        }
        this.stalled = false;
        showConnectionProblem(null);
    }

    private noticeLoss(): void {
        if (this.stalled) {
            this.stalled = false;
            showConnectionProblem("lost");
        }
        this.lostNoticeTimer ??= setTimeout(() => showConnectionProblem("lost"), LOST_NOTICE_MS);
    }

    private openSocket(): void {
        this.isHeard = false;
        this.noticeLoss();
        this.page.onStatus("connecting", this.attempts);
        const returning = this.hasJoined ? "&returning" : "";
        this.socket.connect(`${this.url}?page=${this.pageId}${returning}`);
    }

    private openSocketAfter(delayMs: number): void {
        this.cancelRetry();
        this.retryTimer = setTimeout(() => {
            this.cancelRetry();
            this.openSocket();
        }, delayMs);
    }

    private onSocketStatus(status: SocketStatus): void {
        if (status === "connected") {
            this.page.onStatus("connected", this.attempts);
            return;
        }
        if (!this.page.hasEnded() && this.retryTimer === null) {
            this.scheduleReconnect();
        }
        if (this.retryTimer === null || this.joinRetryPending) {
            this.clearNotice();
        } else {
            this.noticeLoss();
        }
        this.page.onStatus(this.retryTimer === null ? "disconnected" : "retrying", this.attempts);
    }

    private scheduleReconnect(): void {
        if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
            return;
        }
        const delay = Math.min(
            RECONNECT_FIRST_DELAY_MS * 2 ** this.attempts,
            RECONNECT_MAX_DELAY_MS,
        );
        this.attempts += 1;
        this.openSocketAfter(delay);
    }
}
