import { type MountedView } from "@ronin/shared/router";

import { t } from "@/i18n";
import { makeInertOutside } from "@/inert-outside";
import { LobbySocket } from "@/lobby-socket";
import { bindToPageLifetime, bindToResume } from "@/page-lifetime";
import { takeCreatedRoom } from "@/room/created-room";
import {
    type Navigate,
    RESUME_RECONNECT_AFTER_HIDDEN_MS,
    buildActionCallbacks,
    buildMessageHandlers,
    buildStatusHandler,
    cancelGameReopen,
    cancelShare,
    cancelTableSaved,
    fetchRoomConfig,
    handleMessage,
    joinRoom,
    leaveOnPageExit,
    reconnectOnResume,
    rejoinOnPageShow,
} from "@/room/handlers";
import {
    PAGE_ERROR,
    type PageError,
    type RoomConfig,
    type RoomConfigAnswer,
    type RoomPreview,
    type RoomState,
    WIDE_ROOM,
    createRoomState,
    isSeated,
    setWide,
} from "@/room/state";
import { renderRoom } from "@/room/ui";

export interface RoomViewDeps {
    readonly navigate: Navigate;
}

interface OpenRoomDeps extends RoomViewDeps {
    readonly mountKey: symbol;
    readonly preview: RoomPreview | null;
    readonly roomUrl: string;
}

const TABLE_GONE_URL = "/?notice=table_gone";

function showRoomFrame(
    host: HTMLElement,
    { mountKey, navigate }: OpenRoomDeps,
    pageError: PageError | null,
): MountedView {
    const state = createRoomState();
    state.pageError = pageError;
    function draw(): void {
        renderRoom({
            actions: buildActionCallbacks(state, draw, navigate),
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

function bindRoomToPage(state: RoomState, rejoin: () => void): () => void {
    const unbindLifetime = bindToPageLifetime({
        release: () => leaveOnPageExit(state),
        restore: () => rejoinOnPageShow(state, rejoin),
    });
    const unbindResume = bindToResume(
        () => reconnectOnResume(state, rejoin),
        RESUME_RECONNECT_AFTER_HIDDEN_MS,
    );
    return () => {
        unbindLifetime();
        unbindResume();
    };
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
    const state = createRoomState(deps.preview, config.table);
    const page = {
        actions: buildActionCallbacks(state, draw, deps.navigate),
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
    function rejoin(): void {
        joinRoom(state, draw, config.wsUrl);
    }
    const handlers = buildMessageHandlers(state, draw, rejoin);

    state.socket = new LobbySocket(
        (message) => handleMessage(handlers, message),
        buildStatusHandler(state, draw, rejoin),
    );

    const unbindPage = bindRoomToPage(state, rejoin);
    const unfollowWidth = followRoomWidth(state, draw);
    rejoin();
    return {
        leavingGivesUpSeat: () => isSeated(state),
        rerender: draw,
        unmount: () => {
            disposed = true;
            cancelShare(state);
            cancelTableSaved(state);
            cancelGameReopen(state);
            leaveOnPageExit(state);
            unbindPage();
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
            return showRoomFrame(host, deps, { code: PAGE_ERROR.PAGE_SETUP_FAILED });
        }
    }
}

export function mountRoomView(host: HTMLElement, roomId: string, deps: RoomViewDeps): MountedView {
    const created = takeCreatedRoom(roomId);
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
    let shown = showRoomFrame(host, openDeps, null);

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
