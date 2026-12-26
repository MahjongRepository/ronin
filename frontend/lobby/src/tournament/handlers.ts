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
import { type TableSettings, changesTable, readMessageTable } from "@/table-settings";
import {
    TOURNAMENT_DELETED,
    TOURNAMENT_FINISHED,
    describeTournamentError,
} from "@/tournament/errors";
import {
    PAGE_ERROR,
    type TournamentConfigAnswer,
    type TournamentState,
    createTournamentState,
    isChatShown,
    isFinished,
    isLive,
    parseFinishedAt,
    parseRenamedName,
    readTournamentConfigAnswer,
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

    function onJoined(message: Record<string, unknown>): void {
        state.reconnecting = false;
        session.resetAttempts();
        state.joined = true;
        state.players = readNames(message) ?? [];
        state.games = readCurrentGames(message);
        state.table = readMessageTable(message);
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
        if (state.tab === "settings") {
            state.ownerError = "tournament.owner.settings_failed";
        } else {
            appendChat({ kind: "system", text: describeTournamentError(code) });
        }
        render();
    }

    function onSettingsChanged(message: Record<string, unknown>): void {
        state.table = readMessageTable(message);
        state.ownerError = null;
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

function changeTable(
    state: TournamentState,
    session: SocketSession,
    change: Partial<TableSettings>,
): void {
    if (isLive(state) && state.table !== null && changesTable(state.table, change)) {
        session.send({ table: change, type: "change_settings" });
    }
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
        name: state.name,
        pastGames: state.pastGames,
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
    state.ownerError = null;
    render();
    return true;
}

async function renameTournament(
    state: TournamentState,
    context: OwnerContext,
    name: string,
): Promise<void> {
    if (!startOwnerAction(state, context.render)) {
        return;
    }
    const result = await apiPost(`${tournamentApiPath(context.tournamentId)}/rename`, { name });
    if (!context.isDisposed()) {
        showRenamed(state, result);
        context.render();
    }
}

function showRenamed(state: TournamentState, result: ApiResult): void {
    state.ownerBusy = false;
    const renamed = result.ok ? parseRenamedName(result.data) : null;
    if (renamed === null) {
        console.error("tournament not renamed", result.ok ? "invalid answer" : result.error);
        state.ownerError = "tournament.owner.rename_failed";
        return;
    }
    state.name = renamed;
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
    state.ownerBusy = false;
    const finishedAt = result.ok ? parseFinishedAt(result.data) : null;
    if (finishedAt === null) {
        console.error("tournament not finished", result.ok ? "invalid answer" : result.error);
        state.ownerError = "tournament.owner.finish_failed";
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
    state.ownerBusy = false;
    if (result.ok) {
        context.navigate("/tournaments", { replace: true });
        return;
    }
    console.error("tournament not deleted", result.error);
    state.ownerError = "tournament.owner.delete_failed";
    context.render();
}

export {
    buildMessageHandlers,
    buildStatusHandler,
    changeTable,
    deleteTournament,
    fetchTournamentConfig,
    finishTournament,
    rejoinOnPageShow,
    renameTournament,
    sendChat,
};
export type { Navigate, OwnerContext, TournamentLoads };
