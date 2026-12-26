import { type ApiResult, isRecord } from "@/api";
import { type ChatEntry } from "@/chat";
import { type CurrentGame } from "@/current-games";
import { type GamesListState, createGamesListState } from "@/history/state";
import { type MessageKey } from "@/i18n";
import { type ConnectionStatus } from "@/socket-session";
import { type TableSettings } from "@/table-settings";

const PAGE_ERROR = {
    GAME_START_INVALID: "game_start_invalid",
    PAGE_SETUP_FAILED: "page_setup_failed",
} as const;

const TOURNAMENT_NOT_FOUND = "tournament_not_found";

const TOURNAMENT_TABS = ["tournament", "settings"] as const;

type TournamentTab = (typeof TOURNAMENT_TABS)[number];

interface TournamentConfig {
    readonly chatMaxLength: number;
    readonly finishedAt: Date | null;
    readonly isOwner: boolean;
    readonly name: string;
    readonly nameMaxLength: number;
    readonly wsUrl: string;
}

type TournamentConfigAnswer =
    | { readonly kind: "open"; readonly config: TournamentConfig }
    | { readonly kind: "gone" }
    | { readonly kind: "failed" };

interface TournamentState {
    chatMessages: ChatEntry[];
    chatOpen: boolean;
    chatUnread: number;
    name: string | null;
    ownerBusy: boolean;
    ownerError: MessageKey | null;
    connectionStatus: ConnectionStatus;
    finishedAt: Date | null;
    games: CurrentGame[];
    handedOff: boolean;
    joined: boolean;
    pageError: string | null;
    readonly pastGames: GamesListState;
    players: string[];
    reconnecting: boolean;
    tab: TournamentTab;
    table: TableSettings | null;
}

function createTournamentState(): TournamentState {
    return {
        chatMessages: [],
        chatOpen: false,
        chatUnread: 0,
        connectionStatus: "connecting",
        finishedAt: null,
        games: [],
        handedOff: false,
        joined: false,
        name: null,
        ownerBusy: false,
        ownerError: null,
        pageError: null,
        pastGames: createGamesListState(),
        players: [],
        reconnecting: false,
        tab: "tournament",
        table: null,
    };
}

function isFinished(state: TournamentState): boolean {
    return state.finishedAt !== null;
}

function hasEnded(state: TournamentState): boolean {
    return state.handedOff || state.pageError !== null || isFinished(state);
}

function isOnline(state: TournamentState): boolean {
    return state.joined && !hasEnded(state);
}

function isLive(state: TournamentState): boolean {
    return isOnline(state) && state.connectionStatus === "connected" && !state.reconnecting;
}

function isChatShown(state: TournamentState): boolean {
    return state.chatOpen && state.tab === "tournament";
}

function isConnectionLost(state: TournamentState): boolean {
    return (
        state.connectionStatus === "disconnected" && state.pageError === null && !isFinished(state)
    );
}

function isPositiveInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isFilledString(value: unknown): value is string {
    return typeof value === "string" && value !== "";
}

function parseFinishedAt(data: unknown): Date | null {
    return isRecord(data) && typeof data.finished_at === "number"
        ? new Date(data.finished_at * 1000)
        : null;
}

function parseTournamentConfig(data: unknown): TournamentConfig | null {
    if (!isRecord(data)) {
        return null;
    }
    const {
        chat_max_length: chatMaxLength,
        finished_at: finishedAt,
        is_owner: isOwner,
        name,
        name_max_length: nameMaxLength,
        ws_url: wsUrl,
    } = data;
    if (
        !isFilledString(name) ||
        !isFilledString(wsUrl) ||
        typeof isOwner !== "boolean" ||
        (finishedAt !== null && typeof finishedAt !== "number") ||
        !isPositiveInteger(chatMaxLength) ||
        !isPositiveInteger(nameMaxLength)
    ) {
        return null;
    }
    return {
        chatMaxLength,
        finishedAt: parseFinishedAt(data),
        isOwner,
        name,
        nameMaxLength,
        wsUrl,
    };
}

function readTournamentConfigAnswer(result: ApiResult): TournamentConfigAnswer {
    if (!result.ok) {
        return result.error === TOURNAMENT_NOT_FOUND ? { kind: "gone" } : { kind: "failed" };
    }
    const config = parseTournamentConfig(result.data);
    return config === null ? { kind: "failed" } : { config, kind: "open" };
}

function parseRenamedName(data: unknown): string | null {
    return isRecord(data) && isFilledString(data.name) ? data.name : null;
}

export {
    PAGE_ERROR,
    TOURNAMENT_NOT_FOUND,
    TOURNAMENT_TABS,
    createTournamentState,
    hasEnded,
    isChatShown,
    isConnectionLost,
    isFinished,
    isLive,
    parseFinishedAt,
    parseRenamedName,
    readTournamentConfigAnswer,
};
export type { TournamentConfig, TournamentConfigAnswer, TournamentState, TournamentTab };
