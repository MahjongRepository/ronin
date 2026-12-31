import { type CharacterId } from "@ronin/shared/characters";
import { type MountedView } from "@ronin/shared/router";

import { type Session, watchLoadedSessions } from "@/app/session";
import { redrawElapsedTimes } from "@/current-games";
import { type BotLevel, type GameMode } from "@/game-modes";
import { makeInertOutside } from "@/inert-outside";
import {
    type LobbyViewContext,
    createRoom,
    loadAccount,
    loadRanked,
    loadRooms,
    pickCharacter,
    startBotGame,
} from "@/lobby/handlers";
import { type LobbyFeedWatch, watchLobbyFeed } from "@/lobby/lobby-feed";
import { createReleaseReload } from "@/lobby/release-reload";
import { shownModeStore } from "@/lobby/shown-mode";
import { type LobbyState, createLobbyState, noticeFromUrl } from "@/lobby/state";
import { renderLobby } from "@/lobby/ui";
import { lastTableStore } from "@/room/last-table";
import { preloadGameOnce, returnToGame, showPlaying } from "@/session";

export interface LobbyViewDeps {
    readonly navigate: (url: string) => void;
    readonly seededSession: Session | null;
}

function dropNoticeFromUrl(url: URL): void {
    if (!url.searchParams.has("notice")) {
        return;
    }
    const clean = new URL(url);
    clean.searchParams.delete("notice");
    window.history.replaceState(window.history.state, "", clean);
}

function loadLobby(
    state: LobbyState,
    context: LobbyViewContext,
    pageMayBeOld: boolean,
): LobbyFeedWatch {
    if (state.account.kind !== "loaded") {
        void loadAccount(state, context);
    }
    const release = createReleaseReload(
        () => state.creating !== null || state.botGame !== null || state.liveGame.returning,
    );
    if (pageMayBeOld) {
        release.checkSoon();
    }
    let feed: LobbyFeedWatch | null = null;
    let stopped = false;
    function reloadFailedRanked(): void {
        if (state.rankedLoadFailed) {
            void loadRanked(state, context);
        }
    }
    async function loadRoomsAndWatch(): Promise<void> {
        const lobbyWsUrl = await loadRooms(state, context);
        if (lobbyWsUrl === null || feed !== null || stopped) {
            return;
        }
        feed = watchLobbyFeed(lobbyWsUrl, {
            onReconnected: () => {
                release.checkSoon();
                void loadRanked(state, context);
            },
            showGames: (games, botsAvailable, playing, maintenance) => {
                state.games = games;
                state.gamesUnavailable = false;
                state.botsAvailable = botsAvailable;
                state.maintenance = maintenance;
                const wasPlaying = state.liveGame.playing;
                if (playing !== null) {
                    showPlaying(state.liveGame, playing);
                }
                if (wasPlaying && !state.liveGame.playing) {
                    void loadRanked(state, context);
                }
                context.render();
                preloadGameOnce();
            },
            showOnline: (count) => {
                state.online = count;
                context.render();
            },
            showRankedWaiting: (waiting) => {
                state.rankedWaiting = waiting;
                context.render();
            },
            showRooms: (rooms) => {
                state.rooms = rooms;
                state.loadFailed = false;
                context.render();
            },
            showUnavailable: (lists) => {
                if (lists === "all") {
                    state.online = 0;
                    state.rankedWaiting = {};
                    state.games = null;
                    state.rooms = null;
                }
                state.gamesUnavailable = true;
                state.loadFailed = state.rooms === null;
                context.render();
            },
        });
    }
    void loadRoomsAndWatch();
    void loadRanked(state, context);
    return {
        retry: () => {
            if (stopped) {
                return;
            }
            state.gamesUnavailable = false;
            state.loadFailed = false;
            reloadFailedRanked();
            context.render();
            if (feed === null) {
                release.checkSoon();
                void loadRoomsAndWatch();
            } else {
                feed.retry();
            }
        },
        stop: () => {
            stopped = true;
            release.stop();
            feed?.stop();
        },
    };
}

export function mountLobbyView(host: HTMLElement, url: URL, deps: LobbyViewDeps): MountedView {
    const state = createLobbyState(noticeFromUrl(url));
    if (deps.seededSession !== null) {
        state.account = { kind: "loaded", user: deps.seededSession.user };
    }
    let disposed = false;
    let gamesFeed: LobbyFeedWatch | null = null;
    let freeCoveredPage: (() => void) | null = null;
    const context = {
        isDisposed: () => disposed,
        navigate: deps.navigate,
        render,
    };
    const actions = {
        createRoom: (mode: GameMode) => void createRoom(state, context, mode),
        pickCharacter: (character: CharacterId) => void pickCharacter(state, context, character),
        playLastTable: () => {
            if (state.lastTable !== null) {
                void startBotGame(state, context, state.lastTable);
            }
        },
        playWithBots: (mode: GameMode, level: BotLevel) =>
            void startBotGame(state, context, { level, mode: mode.roomMode }),
        reloadAccount: () => void loadAccount(state, context),
        removeLastTable: () => {
            lastTableStore.save(null);
            state.lastTable = null;
            render();
            host.querySelector<HTMLButtonElement>(".lobby-create-btn")?.focus();
        },
        retryGames: () => gamesFeed?.retry(),
        returnToGame: () =>
            void returnToGame(state.liveGame, {
                ...context,
                onGameOver: () => void loadRanked(state, context),
            }),
        showMode: (mode: GameMode) => {
            state.shownMode = mode;
            shownModeStore.save(mode.gameType);
            render();
        },
    };

    function render(): void {
        renderLobby(host, state, actions);
        if (state.botGame === null) {
            freeCoveredPage?.();
            freeCoveredPage = null;
        } else {
            freeCoveredPage ??= makeInertOutside(host);
        }
    }

    function reloadLastTable(): void {
        state.lastTable = lastTableStore.load();
        render();
    }

    function refreshOnReturn(event: PageTransitionEvent): void {
        if (event.persisted) {
            state.botGame = null;
            reloadLastTable();
            void loadRanked(state, context);
        }
    }

    dropNoticeFromUrl(url);
    render();
    gamesFeed = loadLobby(state, context, deps.seededSession === null);
    const stopFollowingSession = watchLoadedSessions((session) => {
        state.account = { kind: "loaded", user: session.user };
        render();
    });
    window.addEventListener("pageshow", refreshOnReturn);
    window.addEventListener("storage", reloadLastTable);
    const stopElapsedRedraw = redrawElapsedTimes(render);
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            gamesFeed?.stop();
            stopElapsedRedraw();
            stopFollowingSession();
            window.removeEventListener("pageshow", refreshOnReturn);
            window.removeEventListener("storage", reloadLastTable);
            freeCoveredPage?.();
        },
    };
}
