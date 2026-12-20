import { type MountedView } from "@ronin/shared/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWebSocket } from "@/__tests__/test-helpers";
import { t } from "@/i18n";
import { mountTournamentView } from "@/tournament";

let finishStartSound: (() => void) | null = null;

vi.mock("@/lobby-sounds", () => ({
    afterGameStartSound: (next: () => void) => {
        finishStartSound = next;
    },
    playChatSound: vi.fn(),
}));

const CONFIG_PATH = "/api/lobby/tournaments/cup";
const FINISH_PATH = `${CONFIG_PATH}/finish`;
const FINISHED_AT = 1_700_000_300;

const OPEN_CONFIG = {
    chat_max_length: 1000,
    finished_at: null,
    is_owner: true,
    name: "Spring Cup",
    name_max_length: 50,
    ws_url: "ws://lobby/cup",
};

const FINISHED_CONFIG = {
    ...OPEN_CONFIG,
    finished_at: FINISHED_AT,
    played: [
        {
            end_reason: "completed",
            ended_at: 1_700_000_100,
            game_id: "game-1",
            players: ["Dave", "Carol", "Bob", "Alice"],
            result: [
                { final_score: 450, name: "Bob", place: 1 },
                { final_score: 50, name: "Dave", place: 2 },
                { final_score: -150, name: "Alice", place: 3 },
                { final_score: -350, name: "Carol", place: 4 },
            ],
        },
    ],
};

interface SentRequest {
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

async function joinOpenTournament(): Promise<FakeWebSocket | null> {
    await answer(requestsTo(CONFIG_PATH)[0], OPEN_CONFIG);
    FakeWebSocket.latest?.dispatchEvent(new Event("open"));
    FakeWebSocket.latest?.receive({ players: [], type: "joined" });
    return FakeWebSocket.latest;
}

function standings(): (string | null)[] {
    return [...host.querySelectorAll(".played-game-name")].map((name) => name.textContent);
}

function ownerButtonsDisabled(): boolean[] {
    return [
        ...host.querySelectorAll<HTMLButtonElement>(".tournament-settings button[type='submit']"),
    ].map((button) => button.disabled);
}

function unreadLabel(): string | null | undefined {
    return host.querySelector(".tournament-unread")?.textContent;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal(
        "fetch",
        vi.fn(
            (path: string) =>
                new Promise<Response>((settle) => {
                    requests.push({ path, settle });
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
    vi.useRealTimers();
    sessionStorage.clear();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("finishing the tournament", () => {
    it("keeps the final standings when the earlier of its two page loads fails last", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        await joinOpenTournament();
        host.querySelector<HTMLButtonElement>("#tournament-tab-settings")?.click();
        host.querySelector<HTMLButtonElement>(".tournament-finish button")?.click();
        FakeWebSocket.latest?.receive({ message: "tournament_finished", type: "error" });
        await answer(requestsTo(FINISH_PATH)[0], { finished_at: FINISHED_AT });
        const [, earlier, later] = requestsTo(CONFIG_PATH);

        await answer(later, FINISHED_CONFIG);
        await answer(earlier, { error: "internal_error" }, 500);

        expect(earlier).toBeDefined();
        expect(standings()).toEqual(["Bob", "Dave", "Alice", "Carol"]);
        expect(host.querySelector("[role='alert']")).toBeNull();
    });
});

describe("the owner's controls", () => {
    it.each([
        {
            action: "finish",
            error: "tournament.owner.finish_failed",
            submit: ".tournament-finish button",
        },
        {
            action: "rename",
            error: "tournament.owner.rename_failed",
            submit: ".lobby-tournament-form button",
        },
    ] as const)(
        "are held while a $action runs and freed with its error once it fails",
        async ({ action, error, submit }) => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            await joinOpenTournament();
            host.querySelector<HTMLButtonElement>("#tournament-tab-settings")?.click();

            host.querySelector<HTMLButtonElement>(submit)?.click();
            expect(ownerButtonsDisabled()).toEqual([true, true, true]);
            await answer(
                requestsTo(`${CONFIG_PATH}/${action}`)[0],
                { error: "internal_error" },
                500,
            );

            expect(ownerButtonsDisabled()).toEqual([false, false, false]);
            expect(host.querySelector("[role='alert']")?.textContent).toBe(t(error));
        },
    );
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

    it("is replaced by a new one a second after it drops", async () => {
        const dropped = await joinOpenTournament();

        dropped?.dispatchEvent(new Event("close"));
        vi.advanceTimersByTime(999);
        expect(FakeWebSocket.latest).toBe(dropped);

        vi.advanceTimersByTime(1);
        expect(FakeWebSocket.latest).not.toBe(dropped);
    });
});

describe("the owner's chat", () => {
    it("keeps its draft while Settings is open and counts a line received there as unread until the chat shows again", async () => {
        const socket = await joinOpenTournament();
        host.querySelector<HTMLElement>(".tournament-chat summary")?.click();
        await vi.advanceTimersByTimeAsync(0);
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

describe("a starting tournament game", () => {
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
