import { type z } from "zod/mini";

import { EVENT_TYPE, SESSION_MESSAGE_TYPE } from "@/shared/protocol/constants";
import { WIRE_KEY } from "@/shared/protocol/wire-keys";

import { type CallPromptEvent, parseCallPrompt } from "./call-prompt";
import {
    discardSchema,
    doraRevealedSchema,
    drawNoticeSchema,
    drawSchema,
    errorEventSchema,
    furitenSchema,
    gameEndSchema,
    gameStartedSchema,
    meldSchema,
    nukiSchema,
    paoAssignedSchema,
    riichiDeclaredSchema,
    roundStartedSchema,
    turnSchema,
} from "./events";
import { type GameReconnectedEvent, gameReconnectedSchema } from "./reconnect";
import { type RoundEndEvent, parseRoundEnd } from "./round-results";
import { type SessionMessage, parseSessionMessage } from "./session";

// --- Union types ---

export type GameEvent =
    | z.output<typeof gameStartedSchema>
    | z.output<typeof roundStartedSchema>
    | z.output<typeof drawSchema>
    | z.output<typeof drawNoticeSchema>
    | z.output<typeof discardSchema>
    | z.output<typeof meldSchema>
    | z.output<typeof nukiSchema>
    | z.output<typeof riichiDeclaredSchema>
    | z.output<typeof doraRevealedSchema>
    | z.output<typeof errorEventSchema>
    | z.output<typeof furitenSchema>
    | z.output<typeof gameEndSchema>
    | z.output<typeof turnSchema>
    | z.output<typeof paoAssignedSchema>
    | CallPromptEvent
    | RoundEndEvent;

export type ParsedServerMessage = GameEvent | SessionMessage | GameReconnectedEvent;

// --- Result tuple type ---

export type ParseResult = [Error, null] | [null, ParsedServerMessage];

// --- Internal game event dispatcher ---

function parseGameEvent(raw: Record<string, unknown>, t: number): GameEvent {
    switch (t) {
        case EVENT_TYPE.MELD: {
            return meldSchema.parse(raw);
        }
        case EVENT_TYPE.DRAW: {
            return drawSchema.parse(raw);
        }
        case EVENT_TYPE.DISCARD: {
            return discardSchema.parse(raw);
        }
        case EVENT_TYPE.CALL_PROMPT: {
            return parseCallPrompt(raw);
        }
        case EVENT_TYPE.ROUND_END: {
            return parseRoundEnd(raw);
        }
        case EVENT_TYPE.RIICHI_DECLARED: {
            return riichiDeclaredSchema.parse(raw);
        }
        case EVENT_TYPE.DORA_REVEALED: {
            return doraRevealedSchema.parse(raw);
        }
        case EVENT_TYPE.ERROR: {
            return errorEventSchema.parse(raw);
        }
        case EVENT_TYPE.GAME_STARTED: {
            return gameStartedSchema.parse(raw);
        }
        case EVENT_TYPE.ROUND_STARTED: {
            return roundStartedSchema.parse(raw);
        }
        case EVENT_TYPE.GAME_END: {
            return gameEndSchema.parse(raw);
        }
        case EVENT_TYPE.FURITEN: {
            return furitenSchema.parse(raw);
        }
        case EVENT_TYPE.TURN: {
            return turnSchema.parse(raw);
        }
        case EVENT_TYPE.DRAW_NOTICE: {
            return drawNoticeSchema.parse(raw);
        }
        case EVENT_TYPE.NUKI: {
            return nukiSchema.parse(raw);
        }
        case EVENT_TYPE.PAO_ASSIGNED: {
            return paoAssignedSchema.parse(raw);
        }
        default: {
            throw new Error(`Unknown game event type: EVENT_TYPE=${String(t)}`);
        }
    }
}

// --- Try-parse wrapper ---

/** Whether a decoded live frame is the reconnect snapshot, whether or not it parses. */
export function isSnapshotFrame(raw: Readonly<Record<string, unknown>>): boolean {
    return raw[WIRE_KEY.SESSION_TYPE] === SESSION_MESSAGE_TYPE.GAME_RECONNECTED;
}

export type TileMove = "draw" | "draw_notice" | "discard" | "meld" | "nuki";

export type ArrivalClass =
    | { readonly kind: "move"; readonly move: TileMove; readonly opensWait: boolean }
    | { readonly kind: "wait_opening" }
    | { readonly kind: "boundary"; readonly newHand: boolean }
    | { readonly kind: "other" };

const OTHER_ARRIVAL: ArrivalClass = { kind: "other" };
const BOUNDARY_ARRIVAL: ArrivalClass = { kind: "boundary", newHand: false };

function sessionArrivalClass(sessionType: string): ArrivalClass {
    switch (sessionType) {
        case SESSION_MESSAGE_TYPE.GAME_RECONNECTED:
        case SESSION_MESSAGE_TYPE.ERROR: {
            return BOUNDARY_ARRIVAL;
        }
        default: {
            return OTHER_ARRIVAL;
        }
    }
}

function eventArrivalClass(eventType: number): ArrivalClass {
    switch (eventType) {
        case EVENT_TYPE.DRAW: {
            return { kind: "move", move: "draw", opensWait: true };
        }
        case EVENT_TYPE.DRAW_NOTICE: {
            return { kind: "move", move: "draw_notice", opensWait: false };
        }
        case EVENT_TYPE.DISCARD: {
            return { kind: "move", move: "discard", opensWait: false };
        }
        case EVENT_TYPE.MELD: {
            return { kind: "move", move: "meld", opensWait: false };
        }
        case EVENT_TYPE.NUKI: {
            return { kind: "move", move: "nuki", opensWait: false };
        }
        case EVENT_TYPE.CALL_PROMPT:
        case EVENT_TYPE.TURN: {
            return { kind: "wait_opening" };
        }
        case EVENT_TYPE.ROUND_STARTED: {
            return { kind: "boundary", newHand: true };
        }
        case EVENT_TYPE.GAME_STARTED:
        case EVENT_TYPE.ROUND_END:
        case EVENT_TYPE.GAME_END: {
            return BOUNDARY_ARRIVAL;
        }
        default: {
            return OTHER_ARRIVAL;
        }
    }
}

export function arrivalClassOf(raw: Readonly<Record<string, unknown>>): ArrivalClass {
    const sessionType = raw[WIRE_KEY.SESSION_TYPE];
    if (typeof sessionType === "string") {
        return sessionArrivalClass(sessionType);
    }
    const eventType = raw[WIRE_KEY.EVENT_TYPE];
    if (typeof eventType === "number") {
        return eventArrivalClass(eventType);
    }
    return BOUNDARY_ARRIVAL;
}

function tryParse(raw: Record<string, unknown>): ParsedServerMessage {
    const eventType = raw[WIRE_KEY.EVENT_TYPE];
    if (typeof raw[WIRE_KEY.SESSION_TYPE] === "string") {
        if (isSnapshotFrame(raw)) {
            return gameReconnectedSchema.parse(raw);
        }
        return parseSessionMessage(raw);
    }
    if (typeof eventType === "number") {
        return parseGameEvent(raw, eventType);
    }
    throw new Error("Message has neither 'SESSION_TYPE' (string) nor 'EVENT_TYPE' (number) field");
}

function wrapParseError(raw: Record<string, unknown>, err: unknown): Error {
    const message = err instanceof Error ? err.message : String(err);
    if (typeof raw[WIRE_KEY.EVENT_TYPE] === "number") {
        return new Error(
            `Failed to parse game event EVENT_TYPE=${raw[WIRE_KEY.EVENT_TYPE]}: ${message}`,
            {
                cause: err,
            },
        );
    }
    if (typeof raw[WIRE_KEY.SESSION_TYPE] === "string") {
        return new Error(
            `Failed to parse session message SESSION_TYPE=${raw[WIRE_KEY.SESSION_TYPE]}: ${message}`,
            {
                cause: err,
            },
        );
    }
    return err instanceof Error ? err : new Error(message);
}

/**
 * The fields the live socket stamps on a message for its recipient alone, by wire key, as parsed: a game start's
 * viewer seat, timer settings and game options, a deal's viewer seat and private hand, and the wait id of a turn or call prompt
 * opening, each with its bank. A replay records none of them.
 */
function liveStamps(message: ParsedServerMessage): readonly (readonly [number, unknown])[] {
    switch (message.type) {
        case "game_started": {
            return [
                [WIRE_KEY.SEAT, message.seat],
                [WIRE_KEY.TIMER_SETTINGS, message.timer],
                [WIRE_KEY.GAME_OPTIONS, message.options],
            ];
        }
        case "round_started": {
            return [
                [WIRE_KEY.SEAT, message.seat],
                [WIRE_KEY.MY_TILES, message.myTiles],
            ];
        }
        case "draw":
        case "call_prompt":
        case "turn": {
            return [
                [WIRE_KEY.WAIT_ID, message.waitId],
                [WIRE_KEY.BANK_SECONDS, message.bankSeconds],
            ];
        }
        default: {
            return [];
        }
    }
}

function parseLiveMessage(raw: Record<string, unknown>): ParsedServerMessage {
    const message = tryParse(raw);
    const missing = liveStamps(message).find(([, value]) => value === null);
    if (missing !== undefined) {
        throw new Error(`the live message has no ${missing[0]}, which the server always stamps`);
    }
    return message;
}

function parseResult(
    raw: Record<string, unknown>,
    parse: (raw: Record<string, unknown>) => ParsedServerMessage,
): ParseResult {
    try {
        return [null, parse(raw)];
    } catch (error) {
        return [wrapParseError(raw, error), null];
    }
}

/** Parse a message the live socket sent, complete with what the server stamps for its recipient. */
export function parseServerMessage(raw: Record<string, unknown>): ParseResult {
    return parseResult(raw, parseLiveMessage);
}

/** Parse a message a replay file records, which carries none of the live socket's stamps (`parseReplayLine`). */
export function parseRecordedMessage(raw: Record<string, unknown>): ParseResult {
    return parseResult(raw, tryParse);
}
