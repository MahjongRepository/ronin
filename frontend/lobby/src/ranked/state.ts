import { isCount } from "@/api";
import { readNames } from "@/current-games";
import { type GameLength, type GameMode, gameLengthOfType, gameModeOfType } from "@/game-modes";
import { type ConnectionStatus } from "@/socket-session";

export interface RankedGameType {
    readonly length: GameLength;
    readonly mode: GameMode;
}

export interface RankedQueue {
    readonly botsAvailable: boolean;
    readonly botsJoinAt: number;
    readonly players: readonly string[];
    readonly seats: number;
}

export interface RankedPageError {
    readonly code: string;
    readonly seatedRoomId: string | null;
}

export interface GameReopen {
    readonly offered: boolean;
    readonly url: string;
}

export interface RankedState {
    connectionStatus: ConnectionStatus;
    gameReopen: GameReopen | null;
    readonly gameType: RankedGameType | null;
    handedOff: boolean;
    pageError: RankedPageError | null;
    queue: RankedQueue | null;
    startIsUnderWay: boolean;
}

export const PAGE_ERROR = { GAME_START_INVALID: "game_start_invalid" } as const;

export const UNKNOWN_GAME_TYPE = "unknown_game_type";

export const GUEST_ACCOUNT = "guest_account";

const MS_PER_SECOND = 1000;

const WORTH_WAITING_AGAIN: ReadonlySet<string> = new Set([
    "bots_unavailable",
    "game_server_error",
    "game_server_full",
    "game_server_unavailable",
    "internal_error",
    "maintenance_mode",
    "player_in_game",
]);

export function readRankedGameType(value: string): RankedGameType | null {
    const length = gameLengthOfType(value);
    const mode = gameModeOfType(value);
    return length === null || mode === null ? null : { length, mode };
}

export function createRankedState(gameType: RankedGameType | null): RankedState {
    return {
        connectionStatus: "connecting",
        gameReopen: null,
        gameType,
        handedOff: false,
        pageError: gameType === null ? { code: UNKNOWN_GAME_TYPE, seatedRoomId: null } : null,
        queue: null,
        startIsUnderWay: false,
    };
}

export function parseRankedQueue(
    message: Record<string, unknown>,
    now: number,
): RankedQueue | null {
    const { bots_available: botsAvailable, seats, seconds_left: secondsLeft } = message;
    const players = readNames(message);
    if (
        players === null ||
        typeof botsAvailable !== "boolean" ||
        !isCount(seats) ||
        !isCount(secondsLeft)
    ) {
        return null;
    }
    return { botsAvailable, botsJoinAt: now + secondsLeft * MS_PER_SECOND, players, seats };
}

export function hasEnded(state: RankedState): boolean {
    return state.pageError !== null || state.handedOff;
}

export function isWaitLost(state: RankedState): boolean {
    return state.connectionStatus === "disconnected" && !hasEnded(state);
}

export function offersWaitingAgain(state: RankedState): boolean {
    return (
        isWaitLost(state) ||
        (state.pageError !== null && WORTH_WAITING_AGAIN.has(state.pageError.code))
    );
}

export function secondsUntilBots(queue: RankedQueue, now: number): number {
    return Math.max(0, Math.ceil((queue.botsJoinAt - now) / MS_PER_SECOND));
}

export function isStarting({ queue, startIsUnderWay }: RankedState, now: number): boolean {
    return (
        startIsUnderWay ||
        (queue !== null &&
            (queue.players.length >= queue.seats ||
                (queue.botsAvailable && secondsUntilBots(queue, now) === 0)))
    );
}

export function canStartWithBots(state: RankedState, now: number): boolean {
    return state.queue?.botsAvailable === true && !isStarting(state, now);
}
