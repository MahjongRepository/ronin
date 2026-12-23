import { type MountedView } from "@ronin/shared/router";

import { type GameMode } from "@/game-modes";
import { t } from "@/i18n";
import { makeInertOutside } from "@/inert-outside";
import { handleMessage } from "@/message-handlers";
import { takeCreatedRoom } from "@/room/created-room";
import { withFocus } from "@/room/focus";
import {
    type Navigate,
    buildActionCallbacks,
    buildMessageHandlers,
    buildStatusHandler,
    cancelGameReopen,
    cancelShare,
    cancelTableSaved,
    createRoomTimers,
    fetchRoomConfig,
    rejoinOnPageShow,
} from "@/room/handlers";
import { takeJoinedMode } from "@/room/joined-mode";
import {
    PAGE_ERROR,
    type PageError,
    type RoomConfig,
    type RoomConfigAnswer,
    type RoomPreview,
    type RoomState,
    WIDE_ROOM,
    createRoomState,
    hasEnded,
    isSeated,
    setWide,
} from "@/room/state";
import { renderRoom } from "@/room/ui";
import { SocketSession } from "@/socket-session";

export interface RoomViewDeps {
    readonly navigate: Navigate;
}

interface OpenRoomDeps extends RoomViewDeps {
    readonly mountKey: symbol;
    readonly preview: RoomPreview | null;
    readonly roomUrl: string;
}

const TABLE_GONE_URL = "/?notice=table_gone";

interface RoomFrame {
    readonly mode: GameMode | null;
    readonly pageError: PageError | null;
}

function isWide(): boolean {
    return window.matchMedia(WIDE_ROOM).matches;
}

function showRoomFrame(
    host: HTMLElement,
    { mountKey, navigate }: OpenRoomDeps,
    { mode, pageError }: RoomFrame,
): MountedView {
    const state = createRoomState(isWide(), null, null, mode);
    const timers = createRoomTimers();
    state.pageError = pageError;
    function draw(): void {
        renderRoom({
            actions: withFocus(
                host,
                state,
                buildActionCallbacks(state, { navigate, render: draw, session: null, timers }),
            ),
            chatMaxLength: 0,
            container: host,
            mountKey,
            roomName: pageError === null ? null : t("room.fallback_name"),
            roomUrl: null,
            state,
        });
    }
    draw();
    return { rerender: draw, unmount: () => {} };
}

function leaveGoneRoom(gameUrl: string | null, navigate: Navigate): MountedView {
    if (gameUrl === null) {
        navigate(TABLE_GONE_URL, { replace: true });
    } else {
        window.location.replace(gameUrl);
    }
    return { rerender: () => {}, unmount: () => {} };
}

function followRoomWidth(state: RoomState, draw: () => void): () => void {
    const query = window.matchMedia(WIDE_ROOM);
    function update(): void {
        setWide(state, query.matches);
        draw();
    }
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
}

function openRoom(host: HTMLElement, config: RoomConfig, deps: OpenRoomDeps): MountedView {
    const state = createRoomState(isWide(), deps.preview, config.table, config.mode);
    const timers = createRoomTimers();
    const session: SocketSession = new SocketSession(config.wsUrl, {
        hasEnded: () => hasEnded(state),
        onMessage: (message) => handleMessage(handlers, message),
        onStatus: buildStatusHandler(state, draw),
        restore: () => rejoinOnPageShow(state, () => session.connect()),
    });
    const handlers = buildMessageHandlers(state, draw, session, timers);
    const page = {
        actions: withFocus(
            host,
            state,
            buildActionCallbacks(state, {
                navigate: deps.navigate,
                render: draw,
                session,
                timers,
            }),
        ),
        chatMaxLength: config.chatMaxLength,
        container: host,
        mountKey: deps.mountKey,
        roomName: config.roomName,
        roomUrl: deps.roomUrl,
        state,
    };
    let disposed = false;
    let freeCoveredPage: (() => void) | null = null;
    function draw(): void {
        if (disposed) {
            return;
        }
        renderRoom(page);
        if (state.handedOff && state.pageError === null && freeCoveredPage === null) {
            freeCoveredPage = makeInertOutside(host);
        }
    }
    const unfollowWidth = followRoomWidth(state, draw);
    session.connect();
    return {
        leavingGivesUpSeat: () => isSeated(state),
        rerender: draw,
        unmount: () => {
            disposed = true;
            cancelShare(state, timers);
            cancelTableSaved(state, timers);
            cancelGameReopen(state, timers);
            session.close();
            unfollowWidth();
            freeCoveredPage?.();
        },
    };
}

function showAnswer(host: HTMLElement, answer: RoomConfigAnswer, deps: OpenRoomDeps): MountedView {
    switch (answer.kind) {
        case "open": {
            return openRoom(host, answer.config, deps);
        }
        case "gone": {
            return leaveGoneRoom(answer.gameUrl, deps.navigate);
        }
        case "failed": {
            return showRoomFrame(host, deps, {
                mode: null,
                pageError: { code: PAGE_ERROR.PAGE_SETUP_FAILED },
            });
        }
    }
}

export function mountRoomView(host: HTMLElement, roomId: string, deps: RoomViewDeps): MountedView {
    const created = takeCreatedRoom(roomId);
    const joinedMode = takeJoinedMode(roomId);
    const openDeps = {
        mountKey: Symbol("room mount"),
        navigate: deps.navigate,
        preview: created?.preview ?? null,
        roomUrl: new URL(`/rooms/${encodeURIComponent(roomId)}`, window.location.origin).href,
    };
    if (created !== null) {
        return openRoom(host, created.config, openDeps);
    }
    let disposed = false;
    let shown = showRoomFrame(host, openDeps, { mode: joinedMode, pageError: null });

    async function load(): Promise<void> {
        const answer = await fetchRoomConfig(roomId);
        if (!disposed) {
            shown = showAnswer(host, answer, openDeps);
        }
    }

    void load();
    return {
        leavingGivesUpSeat: () => shown.leavingGivesUpSeat?.() ?? false,
        rerender: () => shown.rerender(),
        unmount: () => {
            disposed = true;
            shown.unmount();
        },
    };
}
