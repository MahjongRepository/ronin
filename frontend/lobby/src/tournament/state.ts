import { type ApiResult, isRecord } from "@/api";
import { type ChatEntry } from "@/chat";
import { type CurrentGame } from "@/current-games";
import { type GamesListState, createGamesListState } from "@/history/state";
import { type MessageKey } from "@/i18n";
import { type ConnectionStatus } from "@/socket-session";
import { type TableSettings, readTableSettings, savedTableStore } from "@/table-settings";
import { NO_OWN_STATS, type OwnStats } from "@/tournament/own-stats";
import { NO_RESULTS, type TournamentResults } from "@/tournament/results";
import { NO_ROUND, type RoundDraft, withNewcomers } from "@/tournament/round";

const PAGE_ERROR = {
    GAME_START_INVALID: "game_start_invalid",
    PAGE_SETUP_FAILED: "page_setup_failed",
} as const;

const TOURNAMENT_NOT_FOUND = "tournament_not_found";

const TOURNAMENT_TABS = ["tournament", "results", "stats", "settings"] as const;

type TournamentTab = (typeof TOURNAMENT_TABS)[number];

interface TournamentProfile {
    readonly name: string;
    readonly players_can_chat: boolean;
}

interface TournamentSettings extends TournamentProfile {
    readonly table: TableSettings;
}

interface SettingsDrafts {
    readonly profile: Partial<TournamentProfile>;
    readonly table: Partial<TableSettings>;
}

type SettingsForm = keyof SettingsDrafts;

type OwnerSection = SettingsForm | "ending";

interface OwnerFailure {
    readonly message: MessageKey;
    readonly section: OwnerSection;
}

interface TournamentConfig {
    readonly chatMaxLength: number;
    readonly finishedAt: Date | null;
    readonly isOwner: boolean;
    readonly nameMaxLength: number;
    readonly settings: TournamentSettings;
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
    drafts: SettingsDrafts;
    ownStats: OwnStats;
    ownerBusy: boolean;
    ownerFailure: OwnerFailure | null;
    savedForm: SettingsForm | null;
    readonly savedTable: TableSettings | null;
    settings: TournamentSettings | null;
    connectionStatus: ConnectionStatus;
    finishedAt: Date | null;
    games: CurrentGame[];
    handedOff: boolean;
    joined: boolean;
    pageError: string | null;
    readonly pastGames: GamesListState;
    players: string[];
    reconnecting: boolean;
    results: TournamentResults;
    round: RoundDraft;
    tab: TournamentTab;
}

const NO_DRAFTS: SettingsDrafts = { profile: {}, table: {} };

function createTournamentState(): TournamentState {
    return {
        chatMessages: [],
        chatOpen: false,
        chatUnread: 0,
        connectionStatus: "connecting",
        drafts: NO_DRAFTS,
        finishedAt: null,
        games: [],
        handedOff: false,
        joined: false,
        ownStats: NO_OWN_STATS,
        ownerBusy: false,
        ownerFailure: null,
        pageError: null,
        pastGames: createGamesListState(),
        players: [],
        reconnecting: false,
        results: NO_RESULTS,
        round: NO_ROUND,
        savedForm: null,
        savedTable: savedTableStore.load(),
        settings: null,
        tab: "tournament",
    };
}

function showOnline(state: TournamentState, players: string[]): void {
    state.players = players;
    const { ladder } = state.round;
    if (ladder !== null) {
        state.round = { ...state.round, ladder: withNewcomers(ladder, players) };
    }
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

function withoutSaved<Values extends object>(
    draft: Partial<Values>,
    saved: Values,
): Partial<Values> {
    const kept = { ...draft };
    for (const key in kept) {
        if (kept[key] === saved[key]) {
            delete kept[key];
        }
    }
    return kept;
}

function draftsBeyond(drafts: SettingsDrafts, settings: TournamentSettings): SettingsDrafts {
    return {
        profile: withoutSaved<TournamentProfile>(drafts.profile, settings),
        table: withoutSaved(drafts.table, settings.table),
    };
}

function showSettings(state: TournamentState, settings: TournamentSettings): void {
    state.settings = settings;
    state.drafts = draftsBeyond(state.drafts, settings);
}

function editSettings(state: TournamentState, edit: Partial<SettingsDrafts>): void {
    if (state.settings === null) {
        return;
    }
    const { profile, table } = state.drafts;
    const edited = {
        profile: { ...profile, ...edit.profile },
        table: { ...table, ...edit.table },
    };
    const savedMayChange = state.ownerBusy;
    state.drafts = savedMayChange ? edited : draftsBeyond(edited, state.settings);
    state.savedForm = null;
}

function endOwnerAction(state: TournamentState): void {
    state.ownerBusy = false;
    if (state.settings !== null) {
        state.drafts = draftsBeyond(state.drafts, state.settings);
    }
}

function hasUnsaved(state: TournamentState, form: SettingsForm): boolean {
    return Object.keys(state.drafts[form]).length > 0;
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

function readTournamentSettings(data: unknown): TournamentSettings | null {
    const settings = isRecord(data) ? data.settings : null;
    if (
        !isRecord(settings) ||
        !isFilledString(settings.name) ||
        typeof settings.players_can_chat !== "boolean"
    ) {
        return null;
    }
    const table = readTableSettings(settings.table);
    return table === null
        ? null
        : { name: settings.name, players_can_chat: settings.players_can_chat, table };
}

function parseTournamentConfig(data: unknown): TournamentConfig | null {
    if (!isRecord(data)) {
        return null;
    }
    const {
        chat_max_length: chatMaxLength,
        finished_at: finishedAt,
        is_owner: isOwner,
        name_max_length: nameMaxLength,
        ws_url: wsUrl,
    } = data;
    const settings = readTournamentSettings(data);
    if (
        settings === null ||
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
        nameMaxLength,
        settings,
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
    editSettings,
    endOwnerAction,
    hasUnsaved,
    readTournamentConfigAnswer,
    readTournamentSettings,
    showOnline,
    showSettings,
};
export type {
    SettingsDrafts,
    TournamentSettings,
    OwnerSection,
    SettingsForm,
    TournamentProfile,
    TournamentConfig,
    TournamentConfigAnswer,
    TournamentState,
    TournamentTab,
};
