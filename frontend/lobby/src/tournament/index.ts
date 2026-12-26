import { type MountedView } from "@ronin/shared/router";

import { askQuestion, dismissQuestion } from "@/app/question";
import { redrawElapsedTimes } from "@/current-games";
import { type GamesListActions } from "@/history/games-list-ui";
import { createLogCopy } from "@/history/log-copy";
import { type GamesPage } from "@/history/state";
import { t } from "@/i18n";
import { handleMessage } from "@/message-handlers";
import { SocketSession } from "@/socket-session";
import {
    type Navigate,
    type OwnerContext,
    type TournamentLoads,
    buildMessageHandlers,
    buildStatusHandler,
    deleteTournament,
    fetchTournamentConfig,
    finishTournament,
    rejoinOnPageShow,
    saveSettings,
    sendChat,
} from "@/tournament/handlers";
import { createPastGames } from "@/tournament/past-games";
import {
    PAGE_ERROR,
    TOURNAMENT_NOT_FOUND,
    type TournamentConfig,
    type TournamentConfigAnswer,
    type TournamentState,
    createTournamentState,
    editSettings,
    hasEnded,
    isChatShown,
    showSettings,
} from "@/tournament/state";
import { type TournamentActions, renderTournament } from "@/tournament/ui";

export interface TournamentViewDeps {
    readonly navigate: Navigate;
}

interface TournamentMount {
    readonly host: HTMLElement;
    readonly navigate: Navigate;
    readonly reload: () => void;
    readonly tournamentId: string;
}

interface TournamentView extends MountedView {
    readonly shownPastGames: () => GamesPage | null;
}

const NO_ACTIONS: TournamentActions = {
    askDelete: () => {},
    askFinish: () => {},
    copyLog: () => {},
    edit: () => {},
    loadMore: () => {},
    refreshPastGames: () => {},
    revertTable: () => {},
    save: () => {},
    selectTab: () => {},
    sendChat: () => false,
    setChatOpen: () => {},
};

function showTournamentFrame(mount: TournamentMount, pageError: string | null): TournamentView {
    const state = createTournamentState();
    state.pageError = pageError;
    function draw(): void {
        renderTournament({
            actions: NO_ACTIONS,
            config: null,
            container: mount.host,
            state,
            tournamentId: mount.tournamentId,
        });
    }
    draw();
    return { rerender: draw, shownPastGames: () => null, unmount: () => {} };
}

function buildActions(
    state: TournamentState,
    owner: OwnerContext,
    session: SocketSession | null,
): Omit<TournamentActions, keyof GamesListActions | "refreshPastGames"> {
    return {
        askDelete: () =>
            askQuestion({
                confirm: t("tournament.owner.delete.answer"),
                detail: t("tournament.owner.delete.warning"),
                onConfirm: () => void deleteTournament(state, owner),
                refuse: t("tournament.owner.cancel"),
                title: t("tournament.owner.delete.question"),
            }),
        askFinish: () =>
            askQuestion({
                confirm: t("tournament.owner.finish.answer"),
                detail: t("tournament.owner.finish.warning"),
                onConfirm: () => void finishTournament(state, owner),
                refuse: t("tournament.owner.cancel"),
                title: t("tournament.owner.finish.question"),
            }),
        edit: (change) => {
            editSettings(state, change);
            owner.render();
        },
        revertTable: () => {
            state.drafts = { ...state.drafts, table: {} };
            state.ownerFailure = null;
            owner.render();
        },
        save: (form) => void saveSettings(state, owner, form),
        selectTab: (tab) => {
            state.tab = tab;
            if (isChatShown(state)) {
                state.chatUnread = 0;
            }
            owner.render();
        },
        sendChat: (text) => session !== null && sendChat(state, session, text),
        setChatOpen: (open) => {
            if (state.chatOpen === open) {
                return;
            }
            state.chatOpen = open;
            state.chatUnread = 0;
            owner.render();
        },
    };
}

function createSession(
    state: TournamentState,
    wsUrl: string,
    draw: () => void,
    loads: TournamentLoads,
): SocketSession {
    const session: SocketSession = new SocketSession(wsUrl, {
        hasEnded: () => hasEnded(state),
        onMessage: (message) => handleMessage(handlers, message),
        onStatus: buildStatusHandler(state, draw),
        restore: () => rejoinOnPageShow(state, () => session.connect()),
    });
    const handlers = buildMessageHandlers(state, draw, session, loads);
    return session;
}

function openTournament(
    mount: TournamentMount,
    config: TournamentConfig,
    shownPastGames: GamesPage | null,
): TournamentView {
    const state = createTournamentState();
    showSettings(state, config.settings);
    state.finishedAt = config.finishedAt;
    state.pastGames.page = shownPastGames;
    let disposed = false;
    const { navigate, reload, tournamentId } = mount;
    const pastGames = createPastGames(state, tournamentId, draw);
    const logCopy = createLogCopy((status) => {
        state.pastGames.copyStatus = status;
        draw();
    });
    const session =
        config.finishedAt === null
            ? createSession(state, config.wsUrl, draw, {
                  refreshPastGames: pastGames.refresh,
                  reload,
              })
            : null;
    const actions: TournamentActions = {
        ...buildActions(
            state,
            { isDisposed: () => disposed, navigate, reload, render: draw, tournamentId },
            session,
        ),
        copyLog: logCopy.copy,
        loadMore: pastGames.loadMore,
        refreshPastGames: pastGames.refresh,
    };
    function draw(): void {
        renderTournament({ actions, config, container: mount.host, state, tournamentId });
    }
    const stopRedraws = session === null ? null : redrawElapsedTimes(draw);
    if (session === null) {
        draw();
        pastGames.refresh();
    } else {
        session.connect();
    }
    return {
        rerender: draw,
        shownPastGames: () => state.pastGames.page,
        unmount: () => {
            disposed = true;
            dismissQuestion();
            session?.close();
            stopRedraws?.();
            pastGames.dispose();
            logCopy.dispose();
        },
    };
}

function showAnswer(
    mount: TournamentMount,
    answer: TournamentConfigAnswer,
    shownPastGames: GamesPage | null,
): TournamentView {
    switch (answer.kind) {
        case "open": {
            return openTournament(mount, answer.config, shownPastGames);
        }
        case "gone": {
            return showTournamentFrame(mount, TOURNAMENT_NOT_FOUND);
        }
        case "failed": {
            return showTournamentFrame(mount, PAGE_ERROR.PAGE_SETUP_FAILED);
        }
    }
}

export function mountTournamentView(
    host: HTMLElement,
    tournamentId: string,
    deps: TournamentViewDeps,
): MountedView {
    const mount = { host, navigate: deps.navigate, reload: () => void load(), tournamentId };
    let disposed = false;
    let loadRequest = 0;
    let shown = showTournamentFrame(mount, null);

    async function load(): Promise<void> {
        loadRequest += 1;
        const request = loadRequest;
        const answer = await fetchTournamentConfig(tournamentId);
        if (disposed || request !== loadRequest) {
            return;
        }
        shown.unmount();
        shown = showAnswer(mount, answer, shown.shownPastGames());
    }

    void load();
    return {
        rerender: () => shown.rerender(),
        unmount: () => {
            disposed = true;
            shown.unmount();
        },
    };
}
