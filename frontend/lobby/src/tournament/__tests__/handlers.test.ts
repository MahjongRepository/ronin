import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { FakeWebSocket, buildSession, loseConnection } from "@/__tests__/test-helpers";
import { finalScoreText } from "@/history/final-score";
import { formatList, t } from "@/i18n";
import { LobbySocket } from "@/lobby-socket";
import { afterGameStartSound, playChatSound } from "@/lobby-sounds";
import { handleMessage } from "@/message-handlers";
import { RECONNECT_FIRST_DELAY_MS } from "@/socket-session";
import { STANDARD_TABLE } from "@/table-settings";
import {
    type TournamentLoads,
    buildMessageHandlers,
    buildStatusHandler,
} from "@/tournament/handlers";
import {
    TOURNAMENT_NOT_FOUND,
    type TournamentState,
    type TournamentTab,
    createTournamentState,
    hasEnded,
    isConnectionLost,
    readTournamentConfigAnswer,
} from "@/tournament/state";
import { type TournamentActions, renderTournament } from "@/tournament/ui";

vi.mock("@/lobby-sounds", () => ({ afterGameStartSound: vi.fn(), playChatSound: vi.fn() }));

const SETTINGS = {
    description: { en: "", ja: "", ru: "" },
    name: "Cup",
    players_can_chat: true,
    starts_at: null,
    table: STANDARD_TABLE,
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
    selectTab: () => {},
    sendChat: () => false,
    setChatOpen: () => {},
    sortResults: () => {},
};

function buildLoads(): TournamentLoads {
    return { refreshLists: vi.fn(), reload: vi.fn() };
}

function buildTournament() {
    const state = createTournamentState();
    const handlers = buildMessageHandlers(state, vi.fn(), buildSession(), buildLoads());
    handleMessage(handlers, { players: ["Alice", "Bob"], type: "joined" });
    return { handlers, state };
}

function mountPage(state: ReturnType<typeof createTournamentState>) {
    const container = document.createElement("div");
    return {
        container,
        render: () =>
            renderTournament({
                actions: NO_ACTIONS,
                config: null,
                container,
                state,
                tournamentId: "cup",
            }),
    };
}

function squeezedText(element: Element | null | undefined): string | undefined {
    return element?.textContent?.replace(/\s+/g, " ").trim();
}

describe("buildMessageHandlers", () => {
    test("keeps the current games from the join, shows started ones on top and drops ended ones", () => {
        const state = createTournamentState();
        const handlers = buildMessageHandlers(state, vi.fn(), buildSession(), buildLoads());
        handleMessage(handlers, {
            games: [
                {
                    game_id: "g1",
                    game_type: "hanchan",
                    players: ["A", "B", "C", "D"],
                    started_at: 1_700_000_000,
                },
            ],
            players: [],
            type: "joined",
        });

        handleMessage(handlers, {
            game_id: "g2",
            players: ["E", "F", "G", "H"],
            time: 1_700_000_600,
            type: "game_started",
        });
        const page = mountPage(state);
        page.render();
        expect(
            [...page.container.querySelectorAll('a[href^="/play/observe/"]')].map((link) =>
                link.getAttribute("href"),
            ),
        ).toEqual(["/play/observe/g2", "/play/observe/g1"]);

        handleMessage(handlers, {
            end_reason: "abandoned",
            game_id: "g1",
            players: ["A"],
            type: "game_ended",
        });

        expect(state.games.map((game) => [game.gameId, game.players])).toEqual([
            ["g2", ["E", "F", "G", "H"]],
        ]);
    });

    test("appends a chat message with its sender, counts it unread only while the chat is folded and sounds every line but a notice", () => {
        vi.mocked(playChatSound).mockClear();
        const { handlers, state } = buildTournament();

        handleMessage(handlers, { player_name: "Bob", text: "good luck", type: "chat" });
        state.chatOpen = true;
        handleMessage(handlers, { player_name: "Carol", text: "thanks", type: "chat" });
        handleMessage(handlers, { player_name: "Alice", text: "you too", type: "chat" });

        expect(state.chatMessages.at(-1)).toMatchObject({ sender: "Alice", text: "you too" });
        expect(state.chatUnread).toBe(1);
        expect(playChatSound).toHaveBeenCalledTimes(3);

        state.chatOpen = false;
        handleMessage(handlers, { notice: "settings_changed", time: 1, type: "notice" });
        expect(state.chatMessages.filter(({ kind }) => kind === "system")).toHaveLength(1);
        expect(state.chatUnread).toBe(1);
        expect(playChatSound).toHaveBeenCalledTimes(3);
    });

    test("shows the server history as its chat in place of what it showed", () => {
        const { handlers, state } = buildTournament();
        handleMessage(handlers, { player_name: "Bob", text: "good luck", type: "chat" });
        const { container, render } = mountPage(state);

        handleMessage(handlers, {
            messages: [
                { player_name: "Bob", text: "good luck", time: 1_794_393_060, type: "chat" },
                {
                    is_owner: true,
                    player_name: "Carol",
                    text: "thanks",
                    time: 1_794_395_460,
                    type: "chat",
                },
                {
                    end_reason: "completed",
                    notice: "game_ended",
                    players: ["Bob", "Carol"],
                    result: [
                        { final_score: 423, name: "Carol" },
                        { final_score: -423, name: "Bob" },
                    ],
                    time: 1_794_395_470,
                    type: "notice",
                },
                { notice: "from_a_newer_server", time: 1_794_395_480, type: "notice" },
            ],
            type: "history",
        });
        render();

        const entries = [...container.querySelectorAll(".room-chat-entry")].map((entry) => [
            entry.querySelector(".room-chat-sender")?.textContent,
            entry.querySelector(".room-chat-text")?.textContent,
        ]);
        const marked = [...container.querySelectorAll(".room-chat-entry:has(.room-chat-owner)")];
        expect(
            marked.map((entry) => entry.querySelector(".room-chat-sender")?.textContent),
        ).toEqual(["Carol"]);
        const standings = formatList([
            `Carol\u00a0${finalScoreText(42.3)}`,
            `Bob\u00a0${finalScoreText(-42.3)}`,
        ]);
        expect(entries).toEqual([
            ["Bob", "good luck"],
            ["Carol", "thanks"],
            [undefined, t("tournament.notice.game_ended", { result: standings })],
        ]);
    });

    test("ends the page when another tab takes over the connection", () => {
        const { handlers, state } = buildTournament();

        handleMessage(handlers, { message: "replaced_by_new_connection", type: "error" });

        expect(state.pageError).toBe("replaced_by_new_connection");
        expect(isConnectionLost(state)).toBe(false);
    });
});

function joinOverSocket() {
    const state = createTournamentState();
    const { container, render } = mountPage(state);
    const reload = vi.fn();
    const session = buildSession({
        hasEnded: () => hasEnded(state),
        onStatus: buildStatusHandler(state, render),
    });
    const handlers = buildMessageHandlers(state, vi.fn(), session, {
        refreshLists: vi.fn(),
        reload,
    });
    session.connect();
    const rejoin = vi.spyOn(LobbySocket.prototype, "connect").mockClear();
    FakeWebSocket.latest?.dispatchEvent(new Event("open"));
    handleMessage(handlers, { players: ["Alice", "Bob"], type: "joined" });
    return { container, handlers, rejoin, reload };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("a finished tournament", () => {
    test("stops reconnecting, reloads once and keeps only the past games when the owner finishes it", () => {
        const { container, handlers, rejoin, reload } = joinOverSocket();

        handleMessage(handlers, { message: "tournament_finished", type: "error" });
        loseConnection();
        vi.runAllTimers();

        expect(reload).toHaveBeenCalledOnce();
        expect(rejoin).not.toHaveBeenCalled();
        for (const gone of [
            ".current-games",
            ".tournament-online",
            ".tournament-chat",
            "[role=alert]",
        ]) {
            expect(container.querySelector(gone), gone).toBeNull();
        }
        expect(container.querySelector(".tournament-past")).not.toBeNull();
        expect(container.querySelector(".tournament-finished")).not.toBeNull();
    });
});

describe("buildStatusHandler", () => {
    test("keeps the page in place behind a connecting status while a lost socket waits to reconnect", () => {
        const { container, rejoin } = joinOverSocket();

        loseConnection();

        expect(rejoin).not.toHaveBeenCalled();
        expect(container.querySelector(".tournament-online")).not.toBeNull();
        expect(container.querySelector(".tournament-past")).not.toBeNull();
        expect(
            container.querySelector(".tournament-header [role=status] .connection-status-label")
                ?.textContent,
        ).toBe("Connecting…");
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);
        expect(rejoin).toHaveBeenCalledOnce();
    });

    test("does not reconnect when the network returns while the game start sound plays before the handoff", () => {
        const { handlers, rejoin } = joinOverSocket();

        handleMessage(handlers, {
            game_id: "game-1",
            game_ticket: "ticket-1",
            seat_version: 1,
            type: "game_starting",
            ws_url: "ws://game/ws",
        });
        window.dispatchEvent(new Event("online"));

        expect(afterGameStartSound).toHaveBeenCalledWith(expect.any(Function));
        expect(rejoin).not.toHaveBeenCalled();
    });
});

describe("renderTournament", () => {
    const config = {
        chatMaxLength: 100,
        descriptionMaxLength: 1000,
        finishedAt: null,
        isOwner: true,
        nameMaxLength: 80,
        settings: SETTINGS,
        wsUrl: "wss://ronin.test/ws/tournaments/cup",
    };

    function renderWith(
        isOwner: boolean,
        tab: TournamentTab,
        setUp: (state: TournamentState) => void = () => {},
    ): HTMLElement {
        const state = createTournamentState();
        state.settings = SETTINGS;
        state.tab = tab;
        state.joined = true;
        state.connectionStatus = "connected";
        setUp(state);
        const container = document.createElement("div");
        renderTournament({
            actions: NO_ACTIONS,
            config: { ...config, isOwner },
            container,
            state,
            tournamentId: "cup",
        });
        return container;
    }

    test("lets the owner change the settings and delete the tournament, and a player only read its table settings", () => {
        const ownerTournament = renderWith(true, "tournament");
        const ownerSettings = renderWith(true, "settings");
        const player = renderWith(false, "settings");

        expect(ownerTournament.querySelector("[data-setting=delete]")).toBeNull();
        expect(ownerTournament.querySelector(".tournament-start-games")).not.toBeNull();
        expect(ownerSettings.querySelector("[data-setting=delete]")).not.toBeNull();
        expect(ownerSettings.querySelector(".tournament:not(.inactive)")).toBeNull();
        expect(
            player.querySelector("#tournament-tabpanel-settings [data-setting=uma]"),
        ).not.toBeNull();
        expect(player.querySelector("#tournament-tabpanel-settings :is(button, input)")).toBeNull();
        expect(player.querySelector(".tournament-start-games")).toBeNull();
        expect(player.querySelector(".tournament-chat")).not.toBeNull();
    });

    test("shows a player the game history when the tournament finishes while they read its settings", () => {
        const finished = renderWith(false, "settings", (state) => {
            state.finishedAt = new Date();
        });

        expect([...finished.querySelectorAll('[role="tab"]')].map(({ id }) => id)).toEqual([
            "tournament-tab-tournament",
            "tournament-tab-results",
            "tournament-tab-stats",
        ]);
        expect(finished.querySelector(".tournament.inactive")).toBeNull();
    });

    test("names the page only once the config loads, and the fallback only for a page error", () => {
        const state = createTournamentState();
        const page = mountPage(state);
        page.render();
        expect(squeezedText(page.container.querySelector(".tournament-name"))).toBe("");

        state.pageError = TOURNAMENT_NOT_FOUND;
        page.render();

        expect(squeezedText(page.container.querySelector(".tournament-name"))).toBe(
            t("tournament.fallback_name"),
        );
        expect(page.container.querySelector(".tournament-page--entering")).toBeNull();
    });
});

describe("readTournamentConfigAnswer", () => {
    test("tells a deleted tournament from a page that failed to load", () => {
        const gone = readTournamentConfigAnswer({
            data: {},
            error: "tournament_not_found",
            ok: false,
        });
        const failed = readTournamentConfigAnswer({ data: { name: "Cup" }, ok: true });

        expect(gone.kind).toBe("gone");
        expect(failed.kind).toBe("failed");
    });
});
