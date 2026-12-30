import { type GameMode, setQueryGameMode } from "@/shared/game-mode";

const DEFAULT_LOBBY_URL = "/";

/** Lobby server URL — from Vite env in dev, falls back to "/" in production (same origin). */
export function getLobbyUrl(): string {
    return import.meta.env.VITE_LOBBY_URL || DEFAULT_LOBBY_URL;
}

function lobbyPageUrl(path: string): string {
    return `${getLobbyUrl().replace(/\/+$/, "")}${path}`;
}

/** The lobby's game history page, where a replay page sends a reader back. */
export function getLobbyHistoryUrl(): string {
    return lobbyPageUrl("/games");
}

/**
 * Where the game end's confirm leads: the lobby's continue route for the game, to its follow room, its tournament's
 * page or the lobby.
 */
export function gameContinueUrl(gameId: string): string {
    return lobbyPageUrl(`/games/${encodeURIComponent(gameId)}/continue`);
}

export function rankedWaitUrl(storedGameType: string): string {
    return lobbyPageUrl(`/ranked/${encodeURIComponent(storedGameType)}`);
}

/** The signed-in player's own achievements in the lobby. */
export function achievementsPageUrl(): string {
    return lobbyPageUrl("/achievements");
}

/** A game's replay page, shown from `seat` (none: the recorded first dealer's). */
export function replayPageUrl(gameId: string, seat: number | null): string {
    const params = new URLSearchParams();
    if (seat !== null) {
        params.set("seat", String(seat));
    }
    const query = params.toString();
    return lobbyPageUrl(
        `/play/history/${encodeURIComponent(gameId)}${query === "" ? "" : `?${query}`}`,
    );
}

export function wallCheckUrl(): string {
    return lobbyPageUrl("/man/wall");
}

export function aiReviewDownloadUrl(gameId: string): string {
    return lobbyPageUrl(`/api/replays/${encodeURIComponent(gameId)}/tenhou.json`);
}

export interface AnalysedHand {
    readonly notation: string;
    readonly discard: string | null;
    readonly mode: GameMode;
}

function handAnalysisPath({ discard, mode, notation }: AnalysedHand): string {
    const params = new URLSearchParams([["q", notation]]);
    if (discard !== null) {
        params.set("d", discard);
    }
    setQueryGameMode(params, mode);
    return `/tools/analysis?${params.toString()}`;
}

export function handAnalysisPageUrl(hand: AnalysedHand): string {
    return lobbyPageUrl(handAnalysisPath(hand));
}

const DEBUG_OFF_VALUES: ReadonlySet<string> = new Set(["0", "false", "no", "off"]);

/** Whether a page's query asks for its debug view: `?debug` alone or with any value but an off one (`0`, `false`). */
export function isDebugRequested(search: string): boolean {
    const value = new URLSearchParams(search).get("debug");
    return value !== null && !DEBUG_OFF_VALUES.has(value.toLowerCase());
}

/**
 * A game's page under the game client's URL the lobby named, keeping the current query for options such as debug;
 * the router decodes the id back.
 */
export function gamePageUrl(gameClientUrl: string, gameId: string, search: string): string {
    return `${gameClientUrl}/${encodeURIComponent(gameId)}${search}`;
}
