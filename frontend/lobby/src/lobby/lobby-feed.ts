import { type CurrentGame, readCurrentGames } from "@/current-games";
import { LobbySocket, type SocketStatus } from "@/lobby-socket";
import { type LobbyRooms, parseLobbyRooms, parseMaintenanceMode } from "@/lobby/state";
import { bindToPageLifetime, bindToResume } from "@/page-lifetime";
import { type BotCounts, readBotCounts } from "@/room/state";

const GAMES_MESSAGE = "games";
const ROOMS_MESSAGE = "rooms";
const RECONNECT_FIRST_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 15_000;
const MAX_RECONNECT_ATTEMPTS = 24;
const RESUME_RECONNECT_AFTER_HIDDEN_MS = 20_000;
const FIRST_GAMES_DEADLINE_MS = 15_000;

export interface LobbyFeedListeners {
    readonly showGames: (
        games: CurrentGame[],
        botsAvailable: BotCounts,
        playing: boolean | null,
        maintenance: boolean,
    ) => void;
    readonly showRooms: (rooms: LobbyRooms) => void;
    readonly showUnavailable: (lists: "all" | "games") => void;
}

export interface LobbyFeedWatch {
    readonly retry: () => void;
    readonly stop: () => void;
}

function readFeedMessage(message: Record<string, unknown>, listeners: LobbyFeedListeners): void {
    if (message.type === GAMES_MESSAGE) {
        listeners.showGames(
            readCurrentGames(message),
            readBotCounts(message.bots_available),
            typeof message.playing === "boolean" ? message.playing : null,
            parseMaintenanceMode(message),
        );
        return;
    }
    if (message.type !== ROOMS_MESSAGE) {
        return;
    }
    const rooms = parseLobbyRooms(message);
    if (rooms === null) {
        console.error("lobby rooms message invalid", message);
        return;
    }
    listeners.showRooms(rooms);
}

class LobbyFeed {
    private attempts = 0;
    private released = false;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private readonly listeners: LobbyFeedListeners;
    private readonly socket: LobbySocket;
    private readonly url: string;

    constructor(url: string, listeners: LobbyFeedListeners) {
        this.listeners = listeners;
        this.url = url;
        this.socket = new LobbySocket(
            (message) => readFeedMessage(message, listeners),
            (status) => this.onStatus(status),
        );
    }

    connect(): void {
        this.cancelReconnect();
        this.attempts = 0;
        this.released = false;
        this.socket.connect(this.url);
    }

    release(): void {
        this.released = true;
        this.cancelReconnect();
        this.socket.disconnect();
    }

    restore(): void {
        if (this.released) {
            this.connect();
        }
    }

    reconnectOnResume(): void {
        if (!this.released) {
            this.connect();
        }
    }

    private onStatus(status: SocketStatus): void {
        if (status === "connected") {
            this.attempts = 0;
            return;
        }
        this.scheduleReconnect();
    }

    private scheduleReconnect(): void {
        if (this.released || this.timer !== null) {
            return;
        }
        if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
            this.listeners.showUnavailable("all");
            return;
        }
        const delay = Math.min(
            RECONNECT_FIRST_DELAY_MS * 2 ** this.attempts,
            RECONNECT_MAX_DELAY_MS,
        );
        this.attempts += 1;
        this.timer = setTimeout(() => {
            this.timer = null;
            this.socket.connect(this.url);
        }, delay);
    }

    private cancelReconnect(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
}

export function watchLobbyFeed(url: string, listeners: LobbyFeedListeners): LobbyFeedWatch {
    let gamesShown = false;
    let firstGamesDeadline: ReturnType<typeof setTimeout> | null = null;
    function clearFirstGamesDeadline(): void {
        if (firstGamesDeadline !== null) {
            clearTimeout(firstGamesDeadline);
            firstGamesDeadline = null;
        }
    }
    function armFirstGamesDeadline(): void {
        clearFirstGamesDeadline();
        if (gamesShown) {
            return;
        }
        firstGamesDeadline = setTimeout(() => {
            firstGamesDeadline = null;
            listeners.showUnavailable("games");
        }, FIRST_GAMES_DEADLINE_MS);
    }
    const feed = new LobbyFeed(url, {
        ...listeners,
        showGames: (games, botsAvailable, playing, maintenance) => {
            gamesShown = true;
            clearFirstGamesDeadline();
            listeners.showGames(games, botsAvailable, playing, maintenance);
        },
        showUnavailable: (lists) => {
            gamesShown = false;
            listeners.showUnavailable(lists);
        },
    });
    const unbindLifetime = bindToPageLifetime({
        release: () => feed.release(),
        restore: () => feed.restore(),
    });
    const unbindResume = bindToResume(
        () => feed.reconnectOnResume(),
        RESUME_RECONNECT_AFTER_HIDDEN_MS,
    );
    armFirstGamesDeadline();
    feed.connect();
    return {
        retry: () => {
            armFirstGamesDeadline();
            feed.connect();
        },
        stop: () => {
            clearFirstGamesDeadline();
            feed.release();
            unbindLifetime();
            unbindResume();
        },
    };
}
