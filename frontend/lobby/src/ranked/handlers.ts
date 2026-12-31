import { type NavigateOptions } from "@ronin/shared/router";

import { readString } from "@/api";
import { dismissLobbyDialogs } from "@/lobby-dialog";
import { afterGameStartSound } from "@/lobby-sounds";
import { type MessageHandlers } from "@/message-handlers";
import { OCCUPANCY } from "@/occupancy-errors";
import {
    PAGE_ERROR,
    type RankedState,
    canStartWithBots,
    createRankedState,
    hasEnded,
    parseRankedQueue,
} from "@/ranked/state";
import {
    GAME_REOPEN_OFFER_MS,
    enterGame,
    gamePageUrl,
    preloadGameOnce,
    readGameStart,
} from "@/session";
import { type SessionStatus, type SocketSession } from "@/socket-session";

type RankedMessageType = "error" | "game_starting" | "ranked_queue";

export type Navigate = (url: string, options?: NavigateOptions) => void;

export interface RankedActions {
    readonly cancel: () => void;
    readonly reopenGame: () => void;
    readonly startWithBots: () => void;
    readonly waitAgain: () => void;
}

export interface RankedTimers {
    gameReopen: ReturnType<typeof setTimeout> | null;
}

export const JOIN_RETRY_DELAY_MS = 2000;

export function buildStatusHandler(
    state: RankedState,
    render: () => void,
): (status: SessionStatus) => void {
    return (status) => {
        if (status !== "connected") {
            state.queue = null;
        }
        state.connectionStatus = status === "retrying" ? "connecting" : status;
        render();
    };
}

export function buildMessageHandlers(
    state: RankedState,
    render: () => void,
    session: SocketSession,
    timers: RankedTimers,
): MessageHandlers<RankedMessageType> {
    function endPage(code: string, seatedRoomId: string | null = null): void {
        session.release();
        state.pageError = { code, seatedRoomId };
        render();
    }

    return {
        error: (message) => {
            const code = String(message.message);
            if (code === OCCUPANCY.MATCH_STARTING) {
                state.startIsUnderWay = true;
                session.retryJoinAfter(JOIN_RETRY_DELAY_MS);
                render();
                return;
            }
            endPage(code, readString(message, "room_id"));
        },
        game_starting: (message) => {
            const start = readGameStart(message);
            if (start === null) {
                endPage(PAGE_ERROR.GAME_START_INVALID);
                return;
            }
            session.release();
            state.handedOff = true;
            state.startIsUnderWay = true;
            state.gameReopen = { offered: false, url: gamePageUrl(start) };
            timers.gameReopen = setTimeout(() => {
                state.gameReopen = { offered: true, url: gamePageUrl(start) };
                render();
            }, GAME_REOPEN_OFFER_MS);
            dismissLobbyDialogs();
            render();
            afterGameStartSound(() => enterGame(start));
        },
        ranked_queue: (message) => {
            const queue = parseRankedQueue(message, Date.now());
            if (queue === null) {
                console.error("ranked queue message invalid", message);
                return;
            }
            session.confirmJoin();
            state.queue = queue;
            state.startIsUnderWay = false;
            render();
            preloadGameOnce();
        },
    };
}

export function rejoinOnPageShow(state: RankedState, session: SocketSession): void {
    if (!hasEnded(state)) {
        session.rejoin();
    }
}

export function buildActions(
    state: RankedState,
    render: () => void,
    session: SocketSession,
    navigate: Navigate,
): RankedActions {
    return {
        cancel: () => navigate("/", { replace: true }),
        reopenGame: () => {
            if (state.gameReopen !== null) {
                window.location.replace(state.gameReopen.url);
            }
        },
        startWithBots: () => {
            if (canStartWithBots(state, Date.now())) {
                state.startIsUnderWay = session.send({ type: "start_with_bots" });
                render();
            }
        },
        waitAgain: () => {
            Object.assign(state, createRankedState(state.gameType));
            session.connect();
        },
    };
}
