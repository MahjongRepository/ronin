import { type CurrentGame, readCurrentGames } from "@/current-games";
import { type LobbyRooms, parseLobbyRooms, parseMaintenanceMode } from "@/lobby/state";
import { type BotCounts, readBotCounts } from "@/room/state";
import { SocketSession } from "@/socket-session";

const GAMES_MESSAGE = "games";
const ROOMS_MESSAGE = "rooms";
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
    const feedListeners: LobbyFeedListeners = {
        ...listeners,
        showGames: (games, botsAvailable, playing, maintenance) => {
            gamesShown = true;
            clearFirstGamesDeadline();
            listeners.showGames(games, botsAvailable, playing, maintenance);
        },
    };
    const session: SocketSession = new SocketSession(url, {
        hasEnded: () => false,
        onMessage: (message) => readFeedMessage(message, feedListeners),
        onStatus: (status) => {
            if (status === "connected") {
                session.resetAttempts();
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
