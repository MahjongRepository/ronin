import { type MountedView } from "@ronin/shared/router";

import { askQuestion, dismissQuestion } from "@/app/question";
import { redrawElapsedTimes } from "@/current-games";
import { type GamesListActions } from "@/history/games-list-ui";
import { createLogCopy } from "@/history/log-copy";
import { type GamesPage } from "@/history/state";
import { t } from "@/i18n";
import { makeInertOutside } from "@/inert-outside";
import { handleMessage } from "@/message-handlers";
import { GAME_REOPEN_OFFER_MS, type GameStart, gamePageUrl, preloadGameOnce } from "@/session";
import { SocketSession } from "@/socket-session";
import { isChatFirstOpen, renderTournamentLoading } from "@/tournament/frame-ui";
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
import { type LatestLoader } from "@/tournament/latest-loader";
import { NO_OWN_STATS, type OwnStats } from "@/tournament/own-stats";
import { createOwnStatsLoader } from "@/tournament/own-stats-loader";
import { type PastGames, createPastGames } from "@/tournament/past-games";
import { NO_RESULTS, type TournamentResults, nextResultsSort } from "@/tournament/results";
import { createResultsLoader } from "@/tournament/results-loader";
import { createRoundDialog } from "@/tournament/round-dialog";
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
import { type TournamentTab } from "@/tournament/tabs";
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

interface ShownLists {
    readonly ownStats: OwnStats;
    readonly pastGames: GamesPage | null;
    readonly results: TournamentResults;
    readonly tab: TournamentTab;
}

interface TournamentView extends MountedView {
    readonly shownLists: () => ShownLists;
}

const NO_LISTS: ShownLists = {
    ownStats: NO_OWN_STATS,
    pastGames: null,
    results: NO_RESULTS,
    tab: "tournament",
};

const NO_ACTIONS: TournamentActions = {
    askDelete: () => {},
    askFinish: () => {},
    copyLog: () => {},
    edit: () => {},
    loadMore: () => {},
    openRound: () => {},
    refreshOwnStats: () => {},
    refreshPastGames: () => {},
    refreshResults: () => {},
    save: () => {},
    selectDescriptionLocale: () => {},
    selectTab: () => {},
    sendChat: () => false,
    setChatOpen: () => {},
    sortResults: () => {},
};

function showTournamentLoading({ host, tournamentId }: TournamentMount): TournamentView {
    function draw(): void {
        renderTournamentLoading(host, tournamentId);
    }
    draw();
    return { rerender: draw, shownLists: () => NO_LISTS, unmount: () => {} };
}

function showPageError(mount: TournamentMount, pageError: string): TournamentView {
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
    return { rerender: draw, shownLists: () => NO_LISTS, unmount: () => {} };
}

function buildActions(
    state: TournamentState,
    owner: OwnerContext,
    session: SocketSession | null,
    lists: TournamentLists,
): Omit<TournamentActions, keyof GamesListActions | "openRound" | "refreshPastGames"> {
    return {
        askDelete: () =>
            askQuestion({
                confirm: t("tournament.owner.delete.answer"),
                detail: t("tournament.owner.delete.warning"),
                onConfirm: () => void deleteTournament(state, owner),
                refuse: t("common.cancel"),
                title: t("tournament.owner.delete.question"),
            }),
        askFinish: () =>
            askQuestion({
                confirm: t("tournament.owner.finish.answer"),
                detail: t("tournament.owner.finish.warning"),
                onConfirm: () => void finishTournament(state, owner),
                refuse: t("common.cancel"),
                title: t("tournament.owner.finish.question"),
            }),
        edit: (change) => {
            editSettings(state, change);
            owner.render();
        },
        refreshOwnStats: lists.ownStats.refresh,
        refreshResults: lists.results.refresh,
        save: (form) => void saveSettings(state, owner, form),
        selectDescriptionLocale: (locale) => {
            state.descriptionLocale = locale;
            owner.render();
        },
        selectTab: (tab) => {
            state.tab = tab;
            if (isChatShown(state)) {
                state.chatUnread = 0;
            }
            owner.render();
            lists.refreshTab();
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
        sortResults: (column) => {
            state.results = { ...state.results, sort: nextResultsSort(state.results.sort, column) };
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
        restore: () => rejoinOnPageShow(state, () => session.rejoin()),
    });
    const handlers = buildMessageHandlers(state, draw, session, loads);
    return session;
}

interface TournamentLists {
    readonly dispose: () => void;
    readonly ownStats: LatestLoader;
    readonly pastGames: PastGames;
    readonly refresh: () => Promise<void>;
    readonly refreshTab: () => void;
    readonly results: LatestLoader;
}

function createLists(
    state: TournamentState,
    tournamentId: string,
    draw: () => void,
): TournamentLists {
    const pastGames = createPastGames(state, tournamentId, draw);
    const results = createResultsLoader(state, tournamentId, draw);
    const ownStats = createOwnStatsLoader(state, tournamentId, draw);
    function refreshTab(): void {
        if (state.tab === "results") {
            results.refresh();
        }
        if (state.tab === "stats") {
            ownStats.refresh();
        }
    }
    return {
        dispose: () => {
            ownStats.dispose();
            pastGames.dispose();
            results.dispose();
        },
        ownStats,
        pastGames,
        refresh: () => {
            const pastGamesSettled = pastGames.refresh();
            refreshTab();
            return pastGamesSettled;
        },
        refreshTab,
        results,
    };
}

function createOpenState(config: TournamentConfig, shown: ShownLists): TournamentState {
    const state = createTournamentState();
    showSettings(state, config.settings);
    state.finishedAt = config.finishedAt;
    state.chatOpen = isChatFirstOpen();
    state.ownStats = shown.ownStats;
    state.pastGames.page = shown.pastGames;
    state.results = shown.results;
    state.tab = shown.tab;
    return state;
}

function openTournament(
    mount: TournamentMount,
    config: TournamentConfig,
    shown: ShownLists,
): TournamentView {
    const state = createOpenState(config, shown);
    let disposed = false;
    let freeCoveredPage: (() => void) | null = null;
    let reopenOffer: ReturnType<typeof setTimeout> | null = null;
    const { navigate, reload, tournamentId } = mount;
    const lists = createLists(state, tournamentId, draw);
    const roundDialog = createRoundDialog({ state, tournamentId });
    const logCopy = createLogCopy((status) => {
        state.pastGames.copyStatus = status;
        draw();
    });
    const session =
        config.finishedAt === null
            ? createSession(state, config.wsUrl, draw, {
                  offerReopen,
                  refreshLists: () => {
                      void refreshThenPreloadGame();
                      roundDialog.refreshLadder();
                  },
                  reload,
              })
            : null;
    const actions: TournamentActions = {
        ...buildActions(
            state,
            { isDisposed: () => disposed, navigate, reload, render: draw, tournamentId },
            session,
            lists,
        ),
        copyLog: logCopy.copy,
        loadMore: lists.pastGames.loadMore,
        openRound: roundDialog.open,
        refreshPastGames: () => void lists.pastGames.refresh(),
    };
    function draw(): void {
        renderTournament({ actions, config, container: mount.host, state, tournamentId });
        roundDialog.redraw();
        if (state.handedOff) {
            freeCoveredPage ??= makeInertOutside(mount.host);
        }
    }
    function offerReopen(start: GameStart): void {
        reopenOffer = setTimeout(() => {
            state.reopenGame = () => window.location.replace(gamePageUrl(start));
            draw();
        }, GAME_REOPEN_OFFER_MS);
    }
    async function refreshThenPreloadGame(): Promise<void> {
        await lists.refresh();
        if (!disposed) {
            preloadGameOnce();
        }
    }
    const stopRedraws = session === null ? null : redrawElapsedTimes(draw);
    if (session === null) {
        draw();
        void lists.refresh();
    } else {
        session.connect();
    }
    return {
        rerender: draw,
        shownLists: () => ({
            ownStats: state.ownStats,
            pastGames: state.pastGames.page,
            results: state.results,
            tab: state.tab === "settings" ? "tournament" : state.tab,
        }),
        unmount: () => {
            disposed = true;
            dismissQuestion();
            roundDialog.close();
            session?.close();
            stopRedraws?.();
            if (reopenOffer !== null) {
                clearTimeout(reopenOffer);
            }
            freeCoveredPage?.();
            lists.dispose();
            logCopy.dispose();
        },
    };
}

function showAnswer(
    mount: TournamentMount,
    answer: TournamentConfigAnswer,
    shown: ShownLists,
): TournamentView {
    switch (answer.kind) {
        case "open": {
            return openTournament(mount, answer.config, shown);
        }
        case "gone": {
            return showPageError(mount, TOURNAMENT_NOT_FOUND);
        }
        case "failed": {
            return showPageError(mount, PAGE_ERROR.PAGE_SETUP_FAILED);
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
    let shown = showTournamentLoading(mount);

    async function load(): Promise<void> {
        loadRequest += 1;
        const request = loadRequest;
        const answer = await fetchTournamentConfig(tournamentId);
        if (disposed || request !== loadRequest) {
            return;
        }
        shown.unmount();
        shown = showAnswer(mount, answer, shown.shownLists());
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
