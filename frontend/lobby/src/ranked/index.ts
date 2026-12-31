import { type MountedView } from "@ronin/shared/router";

import { lastKnownUser } from "@/app/session";
import { makeInertOutside } from "@/inert-outside";
import { handleMessage } from "@/message-handlers";
import {
    type Navigate,
    type RankedTimers,
    buildActions,
    buildMessageHandlers,
    buildStatusHandler,
    rejoinOnPageShow,
} from "@/ranked/handlers";
import { GUEST_ACCOUNT, createRankedState, hasEnded, readRankedGameType } from "@/ranked/state";
import { renderRankedPage } from "@/ranked/ui";
import { hasSettingsDialogEntry } from "@/settings/dialog";
import { SocketSession } from "@/socket-session";

export interface RankedViewDeps {
    readonly navigate: Navigate;
}

const COUNTDOWN_REDRAW_MS = 250;

function rankedSocketUrl(gameType: string): string {
    const origin = window.location.origin.replace(/^http/, "ws");
    return `${origin}/ws/ranked/${gameType}`;
}

function returnsByHistoryToSettingsLeftover(): boolean {
    if (!hasSettingsDialogEntry()) {
        return false;
    }
    const [load] = performance.getEntriesByType("navigation");
    return load instanceof PerformanceNavigationTiming && load.type === "back_forward";
}

export function mountRankedView(
    host: HTMLElement,
    gameTypeName: string,
    { navigate }: RankedViewDeps,
): MountedView {
    if (returnsByHistoryToSettingsLeftover()) {
        window.location.replace("/");
        return { rerender: () => {}, unmount: () => {} };
    }
    const state = createRankedState(readRankedGameType(gameTypeName));
    if (lastKnownUser()?.isGuest === true) {
        state.pageError ??= { code: GUEST_ACCOUNT, seatedRoomId: null };
    }
    const timers: RankedTimers = { gameReopen: null };
    let disposed = false;
    let freeCoveredPage: (() => void) | null = null;
    const session: SocketSession = new SocketSession(rankedSocketUrl(gameTypeName), {
        hasEnded: () => hasEnded(state),
        keepsOpenSocketOnResume: true,
        onMessage: (message) => handleMessage(handlers, message),
        onStatus: buildStatusHandler(state, draw),
        restore: () => rejoinOnPageShow(state, session),
    });
    const handlers = buildMessageHandlers(state, draw, session, timers);
    const actions = buildActions(state, draw, session, navigate);

    function draw(): void {
        if (disposed) {
            return;
        }
        renderRankedPage(host, state, actions);
        if (state.handedOff) {
            freeCoveredPage ??= makeInertOutside(host);
        }
    }

    draw();
    if (!hasEnded(state)) {
        session.connect();
    }
    const countdown = setInterval(() => {
        if (state.queue !== null && !hasEnded(state)) {
            draw();
        }
    }, COUNTDOWN_REDRAW_MS);
    return {
        rerender: draw,
        unmount: () => {
            disposed = true;
            clearInterval(countdown);
            if (timers.gameReopen !== null) {
                clearTimeout(timers.gameReopen);
            }
            session.close();
            freeCoveredPage?.();
        },
    };
}
