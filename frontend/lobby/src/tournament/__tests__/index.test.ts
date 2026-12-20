import { type MountedView } from "@ronin/shared/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mountTournamentView } from "@/tournament";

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

class TournamentWebSocket extends EventTarget {
    static latest: TournamentWebSocket | null = null;

    constructor() {
        super();
        TournamentWebSocket.latest = this;
    }

    close(): void {}

    receive(message: Record<string, unknown>): void {
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
}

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
    await new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function standings(): (string | null)[] {
    return [...host.querySelectorAll(".played-game-name")].map((name) => name.textContent);
}

beforeEach(() => {
    vi.stubGlobal("WebSocket", TournamentWebSocket);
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
    TournamentWebSocket.latest = null;
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("finishing the tournament", () => {
    it("keeps the final standings when the earlier of its two page loads fails last", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        await answer(requestsTo(CONFIG_PATH)[0], OPEN_CONFIG);
        TournamentWebSocket.latest?.receive({ players: [], type: "joined" });
        host.querySelector<HTMLButtonElement>("#tournament-tab-settings")?.click();
        host.querySelector<HTMLButtonElement>(".tournament-finish button")?.click();
        TournamentWebSocket.latest?.receive({ message: "tournament_finished", type: "error" });
        await answer(requestsTo(FINISH_PATH)[0], { finished_at: FINISHED_AT });
        const [, earlier, later] = requestsTo(CONFIG_PATH);

        await answer(later, FINISHED_CONFIG);
        await answer(earlier, { error: "internal_error" }, 500);

        expect(earlier).toBeDefined();
        expect(standings()).toEqual(["Bob", "Dave", "Alice", "Carol"]);
        expect(host.querySelector("[role='alert']")).toBeNull();
    });
});
