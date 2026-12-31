import { type MountedView } from "@ronin/shared/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWebSocket } from "@/__tests__/test-helpers";
import { type MessageKey, formatList, t } from "@/i18n";
import { GAME_REOPEN_OFFER_MS } from "@/session";
import { mountTournamentView } from "@/tournament";
import { renderTournamentLoading } from "@/tournament/frame-ui";

let finishStartSound: (() => void) | null = null;

vi.mock("@/lobby-sounds", () => ({
    afterGameStartSound: (next: () => void) => {
        finishStartSound = next;
    },
    playChatSound: vi.fn(),
}));

const CONFIG_PATH = "/api/lobby/tournaments/cup";
const FINISH_PATH = `${CONFIG_PATH}/finish`;
const RESULTS_PATH = `${CONFIG_PATH}/results`;
const STATS_PATH = `${CONFIG_PATH}/stats`;
const START_PATH = `${CONFIG_PATH}/games`;
const FINISHED_AT = 1_700_000_300;

const NO_DESCRIPTION = { en: "", ja: "", ru: "" };

const SETTINGS = {
    description: NO_DESCRIPTION,
    name: "Spring Cup",
    players_can_chat: true,
    starts_at: null,
    table: { hints: true, live_delay_minutes: 5, timer: "5+20" },
};

const OPEN_CONFIG = {
    chat_max_length: 1000,
    description_max_length: 1000,
    finished_at: null,
    is_owner: true,
    name_max_length: 50,
    settings: SETTINGS,
    ws_url: "ws://lobby/cup",
};

const FINISHED_CONFIG = { ...OPEN_CONFIG, finished_at: FINISHED_AT };

const GAMES_PATH = "/api/lobby/history?scope=all&tournament_id=cup";

function pastGame(gameId: string, endReason = "completed"): Record<string, unknown> {
    const isCompleted = endReason === "completed";
    return {
        ai_review_url: `/api/replays/${gameId}/tenhou.json`,
        duration_seconds: 2700,
        end_reason: endReason,
        game_id: gameId,
        game_type: "hanchan",
        num_rounds_played: isCompleted ? 8 : null,
        players: ["Bob", "Dave", "Alice", "Carol"].map((name, index) => ({
            final_score: isCompleted ? 450 - index * 300 : null,
            is_viewer: false,
            is_winner: isCompleted && index === 0,
            name,
            place: index + 1,
            score: isCompleted ? 40_000 - index * 10_000 : null,
        })),
        ranked: false,
        started_at: "2026-12-18T09:00:00Z",
        tournament: { name: "Spring Cup", url: "/tournaments/cup" },
        turbo: false,
        viewer_replay_url: `/play/history/${gameId}`,
        wind: "南",
    };
}

function gamesPage(
    games: readonly Record<string, unknown>[],
    total = games.length,
): Record<string, unknown> {
    return {
        games,
        next_before: total > games.length ? games.at(-1)?.game_id : null,
        scope_total: total,
        total,
    };
}

interface SentRequest {
    readonly body: unknown;
    readonly path: string;
    readonly settle: (response: Response) => void;
}

let requests: SentRequest[] = [];
let host = document.createElement("main");
let mounted: MountedView | null = null;

function requestsTo(path: string): SentRequest[] {
    return requests.filter((request) => request.path === path);
}

async function answer(
    request: SentRequest | undefined,
    body: unknown,
    status = 200,
): Promise<void> {
    request?.settle(Response.json(body, { status }));
    await vi.advanceTimersByTimeAsync(0);
}

async function joinOpenTournament(config: object = OPEN_CONFIG): Promise<FakeWebSocket | null> {
    await answer(requestsTo(CONFIG_PATH)[0], config);
    FakeWebSocket.latest?.dispatchEvent(new Event("open"));
    FakeWebSocket.latest?.receive({ players: [], type: "joined" });
    return FakeWebSocket.latest;
}

async function openSettings(): Promise<FakeWebSocket | null> {
    const socket = await joinOpenTournament();
    press("#tournament-tab-settings");
    return socket;
}

function replayLinks(): (string | null)[] {
    return [...host.querySelectorAll(".games-card-link")].map((link) => link.getAttribute("href"));
}

function press(selector: string): void {
    host.querySelector<HTMLElement>(selector)?.click();
}

function confirmEnding(ending: "delete" | "finish"): void {
    press(`[data-setting="${ending}"] button`);
    document.querySelector<HTMLButtonElement>(".lobby-question__confirm")?.click();
}

function typeName(name: string): void {
    const input = host.querySelector<HTMLInputElement>("#tournament-name");
    if (input !== null) {
        input.value = name;
        input.dispatchEvent(new Event("input"));
    }
}

function typeDescription(locale: string, text: string): void {
    const input = host.querySelector<HTMLTextAreaElement>(`#tournament-description-${locale}`);
    if (input !== null) {
        input.value = text;
        input.dispatchEvent(new Event("input"));
    }
}

function shownDescriptionField(): string | undefined {
    return host.querySelector(".tournament-description-panel:not([hidden]) textarea")?.id;
}

function failure(form: string): string | null | undefined {
    return host.querySelector(`[data-form="${form}"] [role='alert']`)?.textContent;
}

function isHeld(selector: string): boolean {
    const button = host.querySelector<HTMLButtonElement>(selector);
    return button?.disabled === true || button?.getAttribute("aria-disabled") === "true";
}

function unreadLabel(): string | null | undefined {
    return host.querySelector(".tournament-unread")?.textContent;
}

function pressedTimer(): string | null | undefined {
    return host
        .querySelector("[data-form='table'] [data-setting='timer'] [aria-pressed='true']")
        ?.textContent.trim();
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal(
        "fetch",
        vi.fn(
            (path: string, init?: RequestInit) =>
                new Promise<Response>((settle) => {
                    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
                    requests.push({ body, path, settle });
                }),
        ),
    );
    host = document.createElement("main");
    document.body.append(host);
    mounted = mountTournamentView(host, "cup", { navigate: vi.fn() });
});

afterEach(() => {
    mounted?.unmount();
    mounted = null;
    requests = [];
    FakeWebSocket.latest = null;
    finishStartSound = null;
    document.documentElement.lang = "en";
    vi.useRealTimers();
    sessionStorage.clear();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("finishing the tournament", () => {
    it("keeps the past games when the earlier of its two page loads fails last", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        await joinOpenTournament();
        await answer(requestsTo(GAMES_PATH)[0], gamesPage([pastGame("g1")]));
        host.querySelector<HTMLButtonElement>("#tournament-tab-settings")?.click();
        confirmEnding("finish");
        FakeWebSocket.latest?.receive({ message: "tournament_finished", type: "error" });
        await answer(requestsTo(FINISH_PATH)[0], { finished_at: FINISHED_AT });
        const [, earlier, later] = requestsTo(CONFIG_PATH);

        await answer(later, FINISHED_CONFIG);
        expect(replayLinks()).toEqual(["/play/history/g1"]);
        await answer(requestsTo(GAMES_PATH)[1], gamesPage([pastGame("g2"), pastGame("g1")]));
        await answer(earlier, { error: "internal_error" }, 500);

        expect(earlier).toBeDefined();
        expect(replayLinks()).toEqual(["/play/history/g2", "/play/history/g1"]);
        expect(host.querySelector("[role='alert']")).toBeNull();
    });
});

describe("the past games", () => {
    it("keep every game shown when a game ends, asking for the list once more for a burst of ends", async () => {
        const socket = await joinOpenTournament();
        await answer(requestsTo(GAMES_PATH)[0], gamesPage([pastGame("g3"), pastGame("g2")], 3));
        host.querySelector<HTMLButtonElement>(".games-more button")?.click();
        await vi.advanceTimersByTimeAsync(0);
        await answer(requestsTo(`${GAMES_PATH}&before=g2`)[0], gamesPage([pastGame("g1")]));
        expect(replayLinks()).toEqual(["g3", "g2", "g1"].map((id) => `/play/history/${id}`));

        socket?.receive({ game_id: "g4", type: "game_ended" });
        socket?.receive({ game_id: "g5", type: "game_ended" });
        await vi.advanceTimersByTimeAsync(0);
        expect(requestsTo(GAMES_PATH)).toHaveLength(2);
        await answer(requestsTo(GAMES_PATH)[1], gamesPage([pastGame("g5"), pastGame("g4")], 5));
        await answer(
            requestsTo(`${GAMES_PATH}&before=g4`)[0],
            gamesPage([pastGame("g3"), pastGame("g2")], 3),
        );

        expect(replayLinks()).toEqual(["g5", "g4", "g3", "g2"].map((id) => `/play/history/${id}`));
        expect(host.querySelector(".games-more button")).not.toBeNull();
    });

    it("say how an unfinished game ended in place of ranks and a replay", async () => {
        await joinOpenTournament();
        await answer(requestsTo(GAMES_PATH)[0], gamesPage([pastGame("g1", "abandoned")]));

        const card = host.querySelector(".games-card");
        expect(card?.querySelector(".games-outcome")?.textContent).toBe(
            t("history.outcome.abandoned"),
        );
        expect(
            [...(card?.querySelectorAll(".games-rank") ?? [])].map((rank) => rank.textContent),
        ).toEqual(["", "", "", ""]);
        expect(replayLinks()).toEqual([]);
    });

    it("offer a retry instead of reading as empty when they fail to load", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const socket = await joinOpenTournament();
        await answer(requestsTo(GAMES_PATH)[0], gamesPage([]));
        socket?.receive({ game_id: "g1", type: "game_ended" });
        await vi.advanceTimersByTimeAsync(0);
        await answer(requestsTo(GAMES_PATH)[1], { error: "internal_error" }, 500);
        expect(host.querySelector(".tournament-past")?.textContent).not.toContain(
            t("tournament.past.empty"),
        );

        host.querySelector<HTMLButtonElement>(".tournament-past [role='alert'] button")?.click();
        await vi.advanceTimersByTimeAsync(0);
        await answer(requestsTo(GAMES_PATH)[2], gamesPage([pastGame("g1")]));

        expect(replayLinks()).toEqual(["/play/history/g1"]);
        expect(host.querySelector(".tournament-past [role='alert']")).toBeNull();
    });
});

function shownPlayers(): (string | undefined)[] {
    return [...host.querySelectorAll(".tournament-results tbody th")].map((name) =>
        name.textContent?.trim(),
    );
}

function sortBy(label: MessageKey): void {
    [...host.querySelectorAll<HTMLButtonElement>(".tournament-results thead button")]
        .find((button) => button.textContent?.trim() === t(label))
        ?.click();
}

function results(
    players: readonly (readonly [name: string, games: number, score: number, tenths: number])[],
): Record<string, unknown> {
    return {
        results: players.map(([name, games, score, tenths], index) => ({
            final_score: tenths,
            games,
            is_bot: false,
            is_viewer: false,
            name,
            place: index + 1,
            score,
        })),
    };
}

describe("the results", () => {
    it("sort by the chosen column and break its ties by the column chosen before it, until a third press cancels it", async () => {
        await joinOpenTournament();
        press("#tournament-tab-results");
        await answer(
            requestsTo(RESULTS_PATH)[0],
            results([
                ["Alice", 1, 40_000, 500],
                ["Bob", 2, 61_000, 120],
                ["Carol", 1, 45_000, -10],
                ["Dave", 2, 58_000, -610],
            ]),
        );
        expect(shownPlayers()).toEqual(["Alice", "Bob", "Carol", "Dave"]);

        sortBy("tournament.results.points");
        expect(shownPlayers()).toEqual(["Bob", "Dave", "Carol", "Alice"]);
        sortBy("tournament.results.points");
        sortBy("tournament.results.games");
        expect(shownPlayers()).toEqual(["Dave", "Bob", "Alice", "Carol"]);

        sortBy("tournament.results.games");
        expect(shownPlayers()).toEqual(["Alice", "Carol", "Dave", "Bob"]);
        sortBy("tournament.results.games");
        expect(shownPlayers()).toEqual(["Alice", "Bob", "Carol", "Dave"]);
        expect(host.querySelector("[data-tie-break]")).toBeNull();
    });

    it("stay open and catch up when a game ends and when the tournament finishes", async () => {
        const socket = await joinOpenTournament();
        press("#tournament-tab-results");
        socket?.receive({ game_id: "g1", type: "game_ended" });
        await answer(requestsTo(RESULTS_PATH)[0], results([]));
        await answer(requestsTo(RESULTS_PATH)[1], results([["Alice", 1, 40_000, 500]]));
        expect(shownPlayers()).toEqual(["Alice"]);

        socket?.receive({ message: "tournament_finished", type: "error" });
        await answer(requestsTo(CONFIG_PATH)[1], { ...FINISHED_CONFIG, is_owner: false });
        expect(shownPlayers()).toEqual(["Alice"]);
        await answer(
            requestsTo(RESULTS_PATH)[2],
            results([
                ["Bob", 1, 45_000, 550],
                ["Alice", 1, 40_000, 500],
            ]),
        );
        expect(shownPlayers()).toEqual(["Bob", "Alice"]);
    });
});

function shownPlacements(): (string | undefined)[] {
    return [...host.querySelectorAll(".stats-bars .stats-value")].map((value) =>
        value.textContent?.trim(),
    );
}

describe("the player's own stats", () => {
    it("follow the tournament's games while open, and stay up through its finish", async () => {
        const socket = await joinOpenTournament();
        press("#tournament-tab-stats");
        await answer(requestsTo(STATS_PATH)[0], { stats: null });
        expect(host.textContent).toContain(t("tournament.stats.empty"));

        socket?.receive({ game_id: "g1", type: "game_ended" });
        await answer(requestsTo(STATS_PATH)[1], { stats: { places: [1, 0, 0, 0], rounds: 9 } });
        expect(shownPlacements()).toEqual(["100.0%", "0.0%", "0.0%", "0.0%"]);

        socket?.receive({ message: "tournament_finished", type: "error" });
        await answer(requestsTo(CONFIG_PATH)[1], { ...FINISHED_CONFIG, is_owner: false });
        expect(shownPlacements()).toEqual(["100.0%", "0.0%", "0.0%", "0.0%"]);
    });

    it("ask a guest to register instead of failing", async () => {
        await joinOpenTournament();
        press("#tournament-tab-stats");
        await answer(requestsTo(STATS_PATH)[0], { error: "guest_account" }, 403);
        expect(host.textContent).toContain(t("stats.guest_title"));
        expect(host.querySelector(".lobby-empty-retry")).toBeNull();
    });
});

describe("the announcement of a tournament", () => {
    it("shows the description in the reader's own language when it is written", async () => {
        document.documentElement.lang = "ru";
        const description = { en: "Eight games", ja: "全8回戦", ru: "Восемь игр" };
        await joinOpenTournament({
            ...OPEN_CONFIG,
            settings: { ...SETTINGS, description, starts_at: Date.now() / 1000 + 60 },
        });

        expect(host.querySelector(".tournament-description")?.textContent).toBe("Восемь игр");
    });

    it("shows the description in another written language until the start time comes", async () => {
        const description = { ...NO_DESCRIPTION, ja: "全8回戦", ru: "Восемь игр" };
        const startsAt = Date.now() / 1000 + 60;
        await joinOpenTournament({
            ...OPEN_CONFIG,
            settings: { ...SETTINGS, description, starts_at: startsAt },
        });
        const shown = host.querySelector(".tournament-description");
        expect([shown?.textContent, shown?.getAttribute("lang")]).toEqual(["全8回戦", "ja"]);

        await vi.advanceTimersByTimeAsync(90_000);
        expect(host.querySelector(".tournament-announcement")).toBeNull();
    });

    it("shows the description without a start time until the owner finishes the tournament", async () => {
        const description = { ...NO_DESCRIPTION, en: "Eight games" };
        const socket = await joinOpenTournament({
            ...OPEN_CONFIG,
            settings: { ...SETTINGS, description },
        });
        expect(host.querySelector(".tournament-announcement")?.textContent.trim()).toBe(
            "Eight games",
        );

        socket?.receive({ message: "tournament_finished", type: "error" });
        expect(host.querySelector(".tournament-announcement")).toBeNull();
    });
});

describe("the owner's settings", () => {
    const SAVE = "[data-form='profile'] [type='submit']";
    const SETTINGS_PATH = `${CONFIG_PATH}/settings`;

    it("save the name and the chat together, holding every request meanwhile and keeping the edits of a failed one", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        await openSettings();
        expect(isHeld(SAVE)).toBe(true);

        typeName(" Summer Cup ");
        press("[data-setting='chat'] [role='switch']");
        press(SAVE);
        expect(requestsTo(SETTINGS_PATH).map(({ body }) => body)).toEqual([
            { name: "Summer Cup", players_can_chat: false },
        ]);
        expect(isHeld(SAVE)).toBe(true);
        expect(isHeld("[data-setting='delete'] button")).toBe(true);
        await answer(requestsTo(SETTINGS_PATH)[0], { error: "internal_error" }, 500);
        expect(failure("profile")).toBe(t("tournament.owner.save_failed"));

        press(SAVE);
        await answer(requestsTo(SETTINGS_PATH)[1], {
            settings: { ...SETTINGS, name: "Summer Cup", players_can_chat: false },
        });

        expect(host.querySelector(".tournament-name")?.textContent).toBe("Summer Cup");
        expect(failure("profile")).toBeUndefined();
        expect(isHeld(SAVE)).toBe(true);
        expect(isHeld("#chat-input")).toBe(false);
    });

    it("open the description in the page's language, switched after the load too, until the owner picks a tab", async () => {
        await openSettings();
        document.documentElement.lang = "ru";
        mounted?.rerender();
        expect(shownDescriptionField()).toBe("tournament-description-ru");

        press("#tournament-description-tab-ja");
        document.documentElement.lang = "en";
        mounted?.rerender();
        expect(shownDescriptionField()).toBe("tournament-description-ja");
    });

    it("save the description a language at a time, keeping what comes after a failed one", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        await openSettings();
        const save = "[data-form='description'] [type='submit']";
        typeDescription("en", "Eight games. ");
        typeDescription("ru", "Восемь игр.");

        press(save);
        const english = { ...NO_DESCRIPTION, en: "Eight games." };
        await answer(requestsTo(SETTINGS_PATH)[0], {
            settings: { ...SETTINGS, description: english },
        });
        await answer(requestsTo(SETTINGS_PATH)[1], { error: "internal_error" }, 500);
        expect(failure("description")).toBe(t("tournament.owner.save_failed"));

        press(save);
        await answer(requestsTo(SETTINGS_PATH)[2], {
            settings: { ...SETTINGS, description: { ...english, ru: "Восемь игр." } },
        });
        expect(requestsTo(SETTINGS_PATH).map(({ body }) => body)).toEqual([
            { description: { en: "Eight games." } },
            { description: { ru: "Восемь игр." } },
            { description: { ru: "Восемь игр." } },
        ]);
        expect(isHeld(save)).toBe(true);
    });

    it("keep a language taken back while an earlier one is being saved", async () => {
        await openSettings();
        typeDescription("en", "Eight games.");
        typeDescription("ru", "Восемь игр.");
        press("[data-form='description'] [type='submit']");
        typeDescription("ru", "");

        const english = { ...NO_DESCRIPTION, en: "Eight games." };
        await answer(requestsTo(SETTINGS_PATH)[0], {
            settings: { ...SETTINGS, description: english },
        });
        await answer(requestsTo(SETTINGS_PATH)[1], {
            settings: { ...SETTINGS, description: { ...english, ru: "Восемь игр." } },
        });

        const russian = host.querySelector<HTMLTextAreaElement>("#tournament-description-ru");
        expect(russian?.value).toBe("");
        expect(isHeld("[data-form='description'] [type='submit']")).toBe(false);
    });

    it("save every language of a description even when the owner leaves the page", async () => {
        await openSettings();
        typeDescription("en", "Eight games.");
        typeDescription("ru", "Восемь игр.");
        press("[data-form='description'] [type='submit']");
        mounted?.unmount();
        await answer(requestsTo(SETTINGS_PATH)[0], { settings: SETTINGS });

        expect(requestsTo(SETTINGS_PATH).at(-1)?.body).toEqual({
            description: { ru: "Восемь игр." },
        });
    });

    it("change the tables only once saved, keeping a change made while saving", async () => {
        const socket = await openSettings();
        press("[data-form='table'] [data-setting='timer'] .settings__option");
        press("[data-form='table'] [data-setting='timer'] .settings__option:nth-of-type(4)");
        expect(isHeld(".tournament-save-table")).toBe(true);

        press("[data-form='table'] [data-setting='timer'] .settings__option");
        const elsewhere = { ...SETTINGS, table: { ...SETTINGS.table, hints: false } };
        socket?.receive({ settings: elsewhere, type: "settings_changed" });
        expect(pressedTimer()).toBe("Turbo");
        press(".tournament-save-table");

        expect(requestsTo(SETTINGS_PATH).map(({ body }) => body)).toEqual([
            { table: { timer: "turbo" } },
        ]);

        press("[data-form='table'] [data-setting='timer'] .settings__option:nth-of-type(4)");
        const applied = { ...elsewhere, table: { ...elsewhere.table, timer: "turbo" } };
        socket?.receive({ settings: applied, type: "settings_changed" });
        await answer(requestsTo(SETTINGS_PATH)[0], { settings: applied });
        expect(pressedTimer()).toBe("5+20");
        expect(isHeld(".tournament-save-table")).toBe(false);
    });

    it("say why the tournament was not finished and free its buttons", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        await openSettings();

        confirmEnding("finish");
        expect(isHeld("[data-setting='finish'] button")).toBe(true);
        await answer(requestsTo(FINISH_PATH)[0], { error: "internal_error" }, 500);

        expect(isHeld("[data-setting='finish'] button")).toBe(false);
        expect(failure("ending")).toBe(t("tournament.owner.finish_failed"));
    });
});

describe("the tournament's socket", () => {
    it("is closed as leaving when the page is unmounted", async () => {
        const socket = await joinOpenTournament();

        mounted?.unmount();

        expect(socket?.close).toHaveBeenCalledExactlyOnceWith(1000);
    });

    it("is replaced by a new one a second after its first connection fails", async () => {
        await answer(requestsTo(CONFIG_PATH)[0], OPEN_CONFIG);
        const failed = FakeWebSocket.latest;

        failed?.dispatchEvent(new Event("error"));
        failed?.dispatchEvent(new Event("close"));
        vi.advanceTimersByTime(999);
        expect(FakeWebSocket.latest).toBe(failed);

        vi.advanceTimersByTime(1);
        expect(FakeWebSocket.latest).not.toBe(failed);
    });
});

describe("the owner's chat", () => {
    it("keeps its draft while Settings is open and counts a line received there as unread until the chat shows again", async () => {
        const socket = await joinOpenTournament();
        expect(host.querySelector<HTMLDetailsElement>(".tournament-chat")?.open).toBe(true);
        const draft = host.querySelector<HTMLInputElement>("#chat-input");
        if (draft !== null) {
            draft.value = "half a thought";
        }

        host.querySelector<HTMLButtonElement>("#tournament-tab-settings")?.click();
        socket?.receive({ player_name: "Bob", text: "good luck", time: 1, type: "chat" });
        expect(unreadLabel()).toBe(t("tournament.chat.unread", { count: 1 }));

        host.querySelector<HTMLButtonElement>("#tournament-tab-tournament")?.click();
        expect(host.querySelector<HTMLInputElement>("#chat-input")?.value).toBe("half a thought");
        expect(unreadLabel()).toBeUndefined();
    });
});

describe("a player's chat", () => {
    it("holds the box while only the owner may write and gives its draft back afterwards", async () => {
        const socket = await joinOpenTournament({ ...OPEN_CONFIG, is_owner: false });
        const draft = host.querySelector<HTMLInputElement>("#chat-input");
        if (draft !== null) {
            draft.value = "half a thought";
        }

        socket?.receive({
            settings: { ...SETTINGS, players_can_chat: false },
            type: "settings_changed",
        });
        expect(isHeld("#chat-input")).toBe(true);

        socket?.receive({ settings: SETTINGS, type: "settings_changed" });
        expect(isHeld("#chat-input")).toBe(false);
        expect(host.querySelector<HTMLInputElement>("#chat-input")?.value).toBe("half a thought");
    });
});

describe("the tournament page while it loads", () => {
    it("keeps its elements from the first frame until the socket joins, so nothing fades in twice", async () => {
        mounted?.unmount();
        host.replaceChildren();
        const loadingHost = document.createElement("main");
        host.append(loadingHost);
        renderTournamentLoading(loadingHost, "cup");
        const parts = [
            ".tournament-page",
            ".tournament-online",
            ".tournament-chat",
            ".list-loading",
        ];
        const drawn = parts.map((part) => loadingHost.querySelector(part));
        expect(drawn).not.toContain(null);

        document.title = "another page";
        requests = [];
        mounted = mountTournamentView(loadingHost, "cup", { navigate: vi.fn() });
        expect(document.title).toContain(t("tournament.fallback_name"));
        await joinOpenTournament();

        expect(parts.filter((part, at) => loadingHost.querySelector(part) !== drawn[at])).toEqual(
            [],
        );
        expect(loadingHost.querySelector(".tournament-side")?.hasAttribute("inert")).toBe(false);
    });

    it("leaves an unsent chat message behind when another tournament opens in its place", async () => {
        await joinOpenTournament();
        const input = host.querySelector<HTMLInputElement>("#chat-input");
        expect(input).not.toBeNull();
        if (input !== null) {
            input.value = "for the first tournament";
        }

        mounted?.unmount();
        mounted = mountTournamentView(host, "league", { navigate: vi.fn() });
        await answer(requestsTo("/api/lobby/tournaments/league")[0], OPEN_CONFIG);
        FakeWebSocket.latest?.dispatchEvent(new Event("open"));
        FakeWebSocket.latest?.receive({ players: [], type: "joined" });

        expect(host.querySelector<HTMLInputElement>("#chat-input")?.value).toBe("");
    });
});

describe("a starting tournament game", () => {
    it("covers the page with the game page's loader, which offers the game again when the page stays", async () => {
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        const socket = await joinOpenTournament();
        socket?.receive({
            game_client_url: "/play",
            game_id: "game-1",
            game_ticket: "ticket-1",
            seat_version: 2,
            type: "game_starting",
            ws_url: "ws://game/ws",
        });

        expect(host.querySelector("#page-loader")).not.toBeNull();
        expect(host.querySelector(".tournament-page")).toBeNull();
        press(".game-reopen-btn");
        expect(replace).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(GAME_REOPEN_OFFER_MS);
        press(".game-reopen-btn");

        expect(replace).toHaveBeenCalledExactlyOnceWith("/play/game-1");
    });

    it("is entered once the start sound ends, even when the page was unmounted meanwhile", async () => {
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        const socket = await joinOpenTournament();
        socket?.receive({
            game_client_url: "/play",
            game_id: "game-1",
            game_ticket: "ticket-1",
            seat_version: 2,
            type: "game_starting",
            ws_url: "ws://game/ws",
        });
        mounted?.unmount();
        expect(replace).not.toHaveBeenCalled();

        finishStartSound?.();

        expect(JSON.parse(sessionStorage.getItem("game_session:game-1") ?? "null")).toEqual({
            claimId: expect.any(String),
            gameTicket: "ticket-1",
            seatVersion: 2,
            wsUrl: "ws://game/ws",
        });
        expect(replace).toHaveBeenCalledExactlyOnceWith("/play/game-1");
    });
});

function rankedPlayer(name: string, place: number): Record<string, unknown> {
    return {
        final_score: 500 - place * 100,
        games: 1,
        is_bot: name.startsWith("ai-"),
        is_viewer: false,
        name,
        place,
        score: 30_000,
    };
}

function dialogPart(selector: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`.lobby-dialog ${selector}`);
}

function chooseSegment(name: MessageKey): void {
    [...document.querySelectorAll<HTMLButtonElement>(".lobby-dialog .mode-switch button")]
        .find((button) => button.textContent.trim() === t(name))
        ?.click();
}

function typePositions(text: string): void {
    const input = document.querySelector<HTMLTextAreaElement>(".lobby-dialog textarea");
    if (input !== null) {
        input.value = text;
        input.dispatchEvent(new Event("input"));
    }
}

async function openDialog(
    online: readonly string[],
    ranked: readonly string[],
): Promise<FakeWebSocket | null> {
    const socket = await joinOpenTournament();
    socket?.receive({ players: online, type: "presence" });
    press(".tournament-start-games");
    await answer(requestsTo(RESULTS_PATH)[0], {
        results: ranked.map((name, index) => rankedPlayer(name, index + 1)),
    });
    return socket;
}

async function submit(): Promise<void> {
    dialogPart("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
}

describe("starting the games", () => {
    it("seats the typed ladder numbers, which keep their players as others come and go", async () => {
        const socket = await openDialog(["Dan", "Amy", "Bob"], ["Amy", "Bob", "Cid"]);
        chooseSegment("tournament.round.manual");
        typePositions("4-2-3-1");
        expect(dialogPart(".round-status")?.textContent).toBe(
            t("tournament.round.problem.offline", { players: "Cid" }),
        );
        await submit();
        expect(requestsTo(START_PATH)).toHaveLength(0);

        socket?.receive({ players: ["Amy", "Aaron", "Cid", "Dan", "Bob"], type: "presence" });
        await submit();

        expect(requestsTo(START_PATH)[0]?.body).toEqual({
            players: ["Dan", "Bob", "Cid", "Amy"],
            seating: "manual",
        });
    });

    it("offers only the failed tables again after a part of the typed ones started", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const names = ["Amy", "Bob", "Cid", "Dan", "Eve", "Fay", "Gus", "Hal"];
        const socket = await openDialog(names, names);
        chooseSegment("tournament.round.manual");
        typePositions("1-2-3-4\n8-7-6-5");
        await submit();
        socket?.receive({ players: names.slice(4), type: "presence" });
        const unstarted = ["Hal", "Gus", "Fay", "Eve"];
        await answer(requestsTo(START_PATH)[0], {
            tables: [
                { game_id: "g1", players: names.slice(0, 4) },
                { error: "game_server_full", players: unstarted },
            ],
        });
        await submit();

        expect(requestsTo(START_PATH)[1]?.body).toEqual({ players: unstarted, seating: "manual" });
    });

    it("lists absent players without seating them, and puts bots on the seats the picked ones leave over once the owner chooses them", async () => {
        const players = ["Amy", "Bob", "Cid", "Dan", "Eve"];
        const socket = await openDialog(players, ["Fay", "Gus"]);
        socket?.receive({ game_id: "g1", players: ["Gus"], type: "game_started" });
        const offline = dialogPart('input[value="Fay"]');
        expect(offline).toMatchObject({ checked: false, disabled: true });
        expect(offline?.closest("li")?.textContent).toContain(t("tournament.round.offline"));
        expect(dialogPart('input[value="Gus"]')?.closest("li")?.textContent).toContain(
            t("tournament.round.playing"),
        );
        await submit();
        expect(requestsTo(START_PATH)).toHaveLength(0);

        chooseSegment("lobby.action.medium_bots");
        expect(dialogPart(".round-status")?.textContent).toBe(
            t("tournament.round.bot_seats", { count: 3 }),
        );
        await submit();

        expect(requestsTo(START_PATH)[0]?.body).toEqual({
            bots: "medium",
            players,
            seating: "random",
        });
    });

    it("puts bots on the typed seats of offline players and on the missing ones, and keeps a failed line as typed", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const socket = await openDialog(
            ["Amy", "Bob", "Dan"],
            ["ai-easy-1", "Amy", "Bob", "Cid", "Dan"],
        );
        chooseSegment("tournament.round.manual");
        chooseSegment("lobby.action.easy_bots");
        typePositions("3");
        await submit();
        expect(requestsTo(START_PATH)).toHaveLength(0);
        expect(dialogPart(".round-status")?.textContent).toBe(
            t("tournament.round.problem.no_player", { line: 1 }),
        );

        typePositions("1\n0-2-3-4");
        expect(dialogPart(".round-tables li:nth-child(2)")?.textContent).toBe(
            formatList([
                t("room.seat.easy_bot"),
                "Bob",
                t("tournament.round.easy_bot_for", { player: "Cid" }),
                "Dan",
            ]),
        );
        const preview = dialogPart(".round-tables")?.textContent;
        await submit();
        socket?.receive({ game_id: "g1", players: ["Amy"], type: "game_started" });
        expect(dialogPart(".round-tables")?.textContent).toBe(preview);
        expect(requestsTo(START_PATH)[0]?.body).toEqual({
            bots: "easy",
            players: ["Amy", "", "", "", "", "Bob", "", "Dan"],
            seating: "manual",
        });
        chooseSegment("lobby.action.medium_bots");

        await answer(requestsTo(START_PATH)[0], {
            tables: [
                { game_id: "g1", players: ["Amy", "", "", ""] },
                { error: "game_server_full", players: ["", "Bob", "", "Dan"] },
            ],
        });
        await submit();
        expect(requestsTo(START_PATH)[1]?.body).toEqual({
            bots: "easy",
            players: ["", "Bob", "", "Dan"],
            seating: "manual",
        });
    });

    it("follows a game's end until a number is typed", async () => {
        const online = ["Amy", "Bob", "Cid", "Dan"];
        const socket = await openDialog(online, online);
        chooseSegment("tournament.round.manual");
        socket?.receive({ game_id: "g1", type: "game_ended" });
        await answer(requestsTo(RESULTS_PATH)[1], {
            results: ["Dan", "Amy", "Bob", "Cid"].map((name, index) => rankedPlayer(name, index)),
        });
        typePositions("1-2-3-4");
        socket?.receive({ game_id: "g2", type: "game_ended" });
        await answer(requestsTo(RESULTS_PATH)[2], {
            results: online.map((name, index) => rankedPlayer(name, index)),
        });
        await submit();

        expect(requestsTo(START_PATH)[0]?.body).toEqual({
            players: ["Dan", "Amy", "Bob", "Cid"],
            seating: "manual",
        });
    });

    it("picks everyone online, the owner too, holds an incomplete round, and names the tables that failed", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const socket = await openDialog(["Owner", "Amy", "Bob"], []);
        await submit();
        expect(requestsTo(START_PATH)).toHaveLength(0);

        const players = ["Owner", "Amy", "Bob", "Cid"];
        socket?.receive({ players, type: "presence" });
        await submit();
        await submit();
        expect(requestsTo(START_PATH).map(({ body }) => body)).toEqual([
            { players, seating: "random" },
        ]);

        await answer(requestsTo(START_PATH)[0], {
            tables: [{ error: "game_server_full", players }],
        });
        expect(dialogPart("[role='alert']")?.textContent).toContain(formatList(players));

        await submit();
        await answer(requestsTo(START_PATH)[1], { tables: [{ game_id: "g1", players }] });
        expect(dialogPart("form")).toBeNull();
    });
});
