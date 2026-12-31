import { isCount, isRecord } from "@/api";
import { type CurrentGame, readCurrentGames } from "@/current-games";
import { type RankedWaiting } from "@/lobby/ranked";
import {
    type LobbyRooms,
    type ModeBotCounts,
    parseLobbyRooms,
    parseMaintenanceMode,
    readModeBotCounts,
} from "@/lobby/state";
import { type MessageHandlers, handleMessage } from "@/message-handlers";
import { SocketSession } from "@/socket-session";

type FeedMessageType = "games" | "online" | "ranked_waiting" | "rooms";

const FIRST_GAMES_DEADLINE_MS = 15_000;

export interface LobbyFeedListeners {
    /** The feed opened after an earlier attempt, failed or lost: the server may have restarted. */
    readonly onReconnected: () => void;
    readonly showGames: (
        games: CurrentGame[],
        botsAvailable: ModeBotCounts,
        playing: boolean | null,
        maintenance: boolean,
    ) => void;
    readonly showOnline: (count: number) => void;
    readonly showRankedWaiting: (waiting: RankedWaiting) => void;
    readonly showRooms: (rooms: LobbyRooms) => void;
    readonly showUnavailable: (lists: "all" | "games") => void;
}

export interface LobbyFeedWatch {
    readonly retry: () => void;
    readonly stop: () => void;
}

function feedHandlers(listeners: LobbyFeedListeners): MessageHandlers<FeedMessageType> {
    return {
        games: (message) => {
            listeners.showGames(
                readCurrentGames(message),
                readModeBotCounts(message),
                typeof message.playing === "boolean" ? message.playing : null,
                parseMaintenanceMode(message),
            );
        },
        online: ({ count }) => {
            if (isCount(count)) {
                listeners.showOnline(count);
            }
        },
        ranked_waiting: ({ waiting }) => {
            listeners.showRankedWaiting(isRecord(waiting) ? waiting : {});
        },
        rooms: (message) => {
            const rooms = parseLobbyRooms(message);
            if (rooms === null) {
                console.error("lobby rooms message invalid", message);
                return;
            }
            listeners.showRooms(rooms);
        },
    };
}

export function watchLobbyFeed(url: string, listeners: LobbyFeedListeners): LobbyFeedWatch {
    let attempts = 0;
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
    const handlers = feedHandlers({
        ...listeners,
        showGames: (games, botsAvailable, playing, maintenance) => {
            gamesShown = true;
            clearFirstGamesDeadline();
            listeners.showGames(games, botsAvailable, playing, maintenance);
        },
    });
    const session: SocketSession = new SocketSession(url, {
        hasEnded: () => false,
        onFirstMessage: () => session.confirmJoin(),
        onMessage: (message) => handleMessage(handlers, message),
        onStatus: (status) => {
            if (status === "connecting") {
                attempts += 1;
            }
            if (status === "connected") {
                if (attempts > 1) {
                    listeners.onReconnected();
                }
            }
            if (status === "disconnected") {
                gamesShown = false;
                listeners.showUnavailable("all");
            }
        },
        restore: () => session.connect(),
    });
    armFirstGamesDeadline();
    session.connect();
    return {
        retry: () => {
            armFirstGamesDeadline();
            session.connect();
        },
        stop: () => {
            clearFirstGamesDeadline();
            session.close();
        },
    };
}
