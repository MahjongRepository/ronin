import { apiGet, isRecord } from "@/api";

import { type GameStart, enterGame, readGameStart } from "./handoff";

const NOT_PLAYING = "not_playing";

/**
 * Whether the user plays a game, and how a click taking them back into it went; `attempt` counts the changes of
 * `playing` a feed reported, so a click outlived by one drops its answer.
 */
export interface LiveGameReturn {
    attempt: number;
    playing: boolean;
    returnFailed: boolean;
    returning: boolean;
}

export interface LiveGameContext {
    readonly isDisposed: () => boolean;
    readonly render: () => void;
}

type LiveGameLookup =
    | { readonly kind: "playing"; readonly game: GameStart }
    | { readonly kind: "none" }
    | { readonly kind: "failed" };

export function createLiveGameReturn(): LiveGameReturn {
    return { attempt: 0, playing: false, returnFailed: false, returning: false };
}

/** Show whether the user plays as a feed reported it; a change drops a click still waiting for its lookup. */
export function showPlaying(live: LiveGameReturn, playing: boolean): void {
    if (live.playing === playing) {
        return;
    }
    live.attempt += 1;
    live.playing = playing;
    live.returnFailed = false;
    live.returning = false;
}

async function lookUpLiveGame(): Promise<LiveGameLookup> {
    const result = await apiGet("/api/game-session");
    if (!result.ok) {
        return result.error === NOT_PLAYING ? { kind: "none" } : { kind: "failed" };
    }
    const game = isRecord(result.data) ? readGameStart(result.data) : null;
    if (game === null) {
        console.error("game session not read", "invalid answer");
        return { kind: "failed" };
    }
    return { game, kind: "playing" };
}

/** Find whether the user plays a game, of any kind, so the page offers the way back into it. */
export async function checkLiveGame(live: LiveGameReturn, context: LiveGameContext): Promise<void> {
    const lookup = await lookUpLiveGame();
    if (context.isDisposed()) {
        return;
    }
    live.playing = lookup.kind === "playing";
    context.render();
}

function finishReturn(
    live: LiveGameReturn,
    lookup: LiveGameLookup,
    context: LiveGameContext,
): void {
    if (lookup.kind === "playing") {
        enterGame(lookup.game);
        return;
    }
    live.returning = false;
    if (lookup.kind === "none") {
        live.playing = false;
    } else {
        live.returnFailed = true;
    }
    context.render();
}

/**
 * Enter the user's live game with a fresh handoff, taking the seat over from any tab that holds it; a game that
 * ended meanwhile drops the offer, and a lookup that failed can be retried.
 */
export async function returnToGame(live: LiveGameReturn, context: LiveGameContext): Promise<void> {
    if (live.returning) {
        return;
    }
    const { attempt } = live;
    live.returning = true;
    live.returnFailed = false;
    context.render();
    const lookup = await lookUpLiveGame();
    if (!context.isDisposed() && live.attempt === attempt) {
        finishReturn(live, lookup, context);
    }
}
