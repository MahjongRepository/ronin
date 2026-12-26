import { type NavigateOptions } from "@ronin/shared/router";

import { type ApiResult, apiGet, apiPost, isRecord, readString } from "@/api";
import { type ChatEntry, type ChatLine } from "@/chat";
import { readCurrentGame, readCurrentGames, readEpochTime, readNames } from "@/current-games";
import { dismissLobbyDialogs } from "@/lobby-dialog";
import { afterGameStartSound, playChatSound } from "@/lobby-sounds";
import { type MessageHandlers } from "@/message-handlers";
import { OCCUPANCY } from "@/occupancy-errors";
import { enterGame, readGameStart } from "@/session";
import { type SessionStatus, type SocketSession } from "@/socket-session";
import {
    TOURNAMENT_DELETED,
    TOURNAMENT_FINISHED,
    describeTournamentError,
} from "@/tournament/errors";
import {
    PAGE_ERROR,
    type SettingsForm,
    type TournamentConfigAnswer,
    type TournamentState,
    createTournamentState,
    endOwnerAction,
    hasUnsaved,
    isChatShown,
    isFinished,
    isLive,
    parseFinishedAt,
    readTournamentConfigAnswer,
    readTournamentSettings,
    showSettings,
} from "@/tournament/state";

type RenderTournament = () => void;

type Navigate = (url: string, options?: NavigateOptions) => void;

interface OwnerContext {
    readonly isDisposed: () => boolean;
    readonly navigate: Navigate;
    readonly reload: () => void;
    readonly render: RenderTournament;
    readonly tournamentId: string;
}

type TournamentMessageType =
    | "chat"
    | "error"
    | "game_ended"
    | "game_started"
    | "game_starting"
    | "history"
    | "joined"
    | "presence"
    | "settings_changed";

function readHistoryChat(entry: unknown): ChatEntry | null {
    if (!isRecord(entry) || typeof entry.time !== "number") {
        return null;
    }
    const sender = readString(entry, "player_name");
    const text = readString(entry, "text");
    if (sender === null || text === null) {
        return null;
    }
    return {
        kind: "player",
        sender,
        sentAt: new Date(entry.time * 1000),
        text,
    };
}

function buildStatusHandler(
    state: TournamentState,
    render: RenderTournament,
): (status: SessionStatus) => void {
    return (status) => {
        if (status === "retrying" || status === "connecting") {
            state.reconnecting = state.joined;
        }
        state.connectionStatus = status === "retrying" ? "connecting" : status;
        render();
    };
}

function showHistory(
    state: TournamentState,
    render: RenderTournament,
    message: Record<string, unknown>,
): void {
    const { messages } = message;
    if (!Array.isArray(messages)) {
        return;
    }
    state.chatMessages = messages
        .map(readHistoryChat)
        .filter((entry): entry is ChatEntry => entry !== null);
    render();
}

function showFinished(state: TournamentState, render: RenderTournament, reload: () => void): void {
    state.finishedAt ??= new Date();
    render();
    reload();
}

interface TournamentLoads {
    readonly refreshPastGames: () => void;
    readonly reload: () => void;
}

function buildMessageHandlers(
    state: TournamentState,
    render: RenderTournament,
    session: SocketSession,
    { refreshPastGames, reload }: TournamentLoads,
): MessageHandlers<TournamentMessageType> {
    function appendChat(line: ChatLine, sentAt = new Date()): void {
        state.chatMessages.push({ ...line, sentAt });
    }

    function endPage(code: string): void {
        session.cancelRetry();
        state.pageError = code;
        render();
    }

    function updateSettings(message: Record<string, unknown>): void {
        const settings = readTournamentSettings(message);
        if (settings !== null) {
            showSettings(state, settings);
        }
    }

    function onJoined(message: Record<string, unknown>): void {
        state.reconnecting = false;
        session.resetAttempts();
        state.joined = true;
        state.players = readNames(message) ?? [];
        state.games = readCurrentGames(message);
        updateSettings(message);
        render();
        refreshPastGames();
    }

    function onPresence(message: Record<string, unknown>): void {
        const players = readNames(message);
        if (players === null) {
            return;
        }
        state.players = players;
        render();
    }

    function onChat(message: Record<string, unknown>): void {
        const sender = readString(message, "player_name");
        const text = readString(message, "text");
        if (sender === null || text === null) {
            return;
        }
        const { time } = message;
        appendChat(
            { kind: "player", sender, text },
            typeof time === "number" ? new Date(time * 1000) : new Date(),
        );
        if (!isChatShown(state)) {
            state.chatUnread += 1;
        }
        render();
        playChatSound();
    }

    function onError(message: Record<string, unknown>): void {
        const code = message.message;
        if (
            !state.joined ||
            state.reconnecting ||
            code === OCCUPANCY.REPLACED_BY_NEW_CONNECTION ||
            code === TOURNAMENT_DELETED
        ) {
            endPage(String(code));
            return;
        }
        appendChat({ kind: "system", text: describeTournamentError(code) });
        render();
    }

    function onSettingsChanged(message: Record<string, unknown>): void {
        updateSettings(message);
        render();
    }

    function onGameStarted(message: Record<string, unknown>): void {
        const players = readNames(message);
        if (players === null) {
            return;
        }
        state.players = state.players.filter((name) => !players.includes(name));
        const game = readCurrentGame(message, readEpochTime(message.time));
        if (game !== null) {
            state.games = [...state.games, game];
        }
        render();
    }

    function onGameEnded(message: Record<string, unknown>): void {
        state.games = state.games.filter((game) => game.gameId !== message.game_id);
        render();
        refreshPastGames();
    }

    function onGameStarting(message: Record<string, unknown>): void {
        session.release();
        const start = readGameStart(message);
        if (!start) {
            endPage(PAGE_ERROR.GAME_START_INVALID);
            return;
        }
        state.handedOff = true;
        dismissLobbyDialogs();
        render();
        afterGameStartSound(() => enterGame(start));
    }

    return {
        chat: onChat,
        error: (message) => {
            if (message.message === TOURNAMENT_FINISHED) {
                session.cancelRetry();
                showFinished(state, render, reload);
                return;
            }
            onError(message);
        },
        game_ended: onGameEnded,
        game_started: onGameStarted,
        game_starting: onGameStarting,
        history: (message) => {
            showHistory(state, render, message);
        },
        joined: onJoined,
        presence: onPresence,
        settings_changed: onSettingsChanged,
    };
}

function sendChat(state: TournamentState, session: SocketSession, text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed || !isLive(state)) {
        return false;
    }
    return session.send({ text: trimmed, type: "chat" });
}

function rejoinOnPageShow(state: TournamentState, rejoin: () => void): void {
    if (state.pageError || isFinished(state)) {
        return;
    }
    Object.assign(state, createTournamentState(), {
        drafts: state.drafts,
        pastGames: state.pastGames,
        settings: state.settings,
        tab: state.tab,
    });
    rejoin();
}

function tournamentApiPath(tournamentId: string): string {
    return `/api/lobby/tournaments/${encodeURIComponent(tournamentId)}`;
}

async function fetchTournamentConfig(tournamentId: string): Promise<TournamentConfigAnswer> {
    const result = await apiGet(tournamentApiPath(tournamentId));
    const answer = readTournamentConfigAnswer(result);
    if (answer.kind === "failed") {
        console.error("tournament config not loaded", result.ok ? "invalid answer" : result.error);
    }
    return answer;
}

function startOwnerAction(state: TournamentState, render: RenderTournament): boolean {
    if (state.ownerBusy) {
        return false;
    }
    state.ownerBusy = true;
    state.ownerFailure = null;
    state.savedForm = null;
    render();
    return true;
}

const SAVE_FAILED = {
    profile: "tournament.owner.save_failed",
    table: "tournament.owner.settings_failed",
} as const;

async function saveSettings(
    state: TournamentState,
    context: OwnerContext,
    form: SettingsForm,
): Promise<void> {
    if (!hasUnsaved(state, form) || !startOwnerAction(state, context.render)) {
        return;
    }
    if (form === "profile" && state.drafts.profile.name !== undefined) {
        const name = state.drafts.profile.name.trim();
        state.drafts = { ...state.drafts, profile: { ...state.drafts.profile, name } };
    }
    const { profile, table } = state.drafts;
    const result = await apiPost(
        `${tournamentApiPath(context.tournamentId)}/settings`,
        form === "table" ? { table } : profile,
    );
    if (!context.isDisposed()) {
        showSaved(state, form, result);
        context.render();
    }
}

function showSaved(state: TournamentState, form: SettingsForm, result: ApiResult): void {
    const settings = result.ok ? readTournamentSettings(result.data) : null;
    if (settings !== null) {
        showSettings(state, settings);
    }
    endOwnerAction(state);
    if (settings === null) {
        console.error("tournament settings not saved", result.ok ? "invalid answer" : result.error);
        state.ownerFailure = { message: SAVE_FAILED[form], section: form };
        return;
    }
    state.savedForm = hasUnsaved(state, form) ? null : form;
}

async function finishTournament(state: TournamentState, context: OwnerContext): Promise<void> {
    if (!startOwnerAction(state, context.render)) {
        return;
    }
    const result = await apiPost(`${tournamentApiPath(context.tournamentId)}/finish`, {});
    if (!context.isDisposed()) {
        showFinishAnswer(state, context, result);
    }
}

function showFinishAnswer(state: TournamentState, context: OwnerContext, result: ApiResult): void {
    endOwnerAction(state);
    const finishedAt = result.ok ? parseFinishedAt(result.data) : null;
    if (finishedAt === null) {
        console.error("tournament not finished", result.ok ? "invalid answer" : result.error);
        state.ownerFailure = { message: "tournament.owner.finish_failed", section: "ending" };
        context.render();
        return;
    }
    state.finishedAt = finishedAt;
    context.render();
    context.reload();
}

async function deleteTournament(state: TournamentState, context: OwnerContext): Promise<void> {
    if (!startOwnerAction(state, context.render)) {
        return;
    }
    const result = await apiPost(`${tournamentApiPath(context.tournamentId)}/delete`, {});
    if (!context.isDisposed()) {
        leaveDeleted(state, context, result);
    }
}

function leaveDeleted(state: TournamentState, context: OwnerContext, result: ApiResult): void {
    endOwnerAction(state);
    if (result.ok) {
        context.navigate("/tournaments", { replace: true });
        return;
    }
    console.error("tournament not deleted", result.error);
    state.ownerFailure = { message: "tournament.owner.delete_failed", section: "ending" };
    context.render();
}

export {
    buildMessageHandlers,
    buildStatusHandler,
    deleteTournament,
    fetchTournamentConfig,
    finishTournament,
    rejoinOnPageShow,
    saveSettings,
    sendChat,
};
export type { Navigate, OwnerContext, TournamentLoads };
