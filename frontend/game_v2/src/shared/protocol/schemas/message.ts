import { type z } from "zod/mini";

import {
    EVENT_TYPE,
    type EventType,
    SESSION_MESSAGE_TYPE,
    type SessionMessageType,
} from "@/shared/protocol/constants";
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
import { type SessionMessage, isSessionMessageType, parseSessionMessage } from "./session";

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

const EVENT_TYPES: ReadonlySet<number> = new Set(Object.values(EVENT_TYPE));

function isEventType(value: number): value is EventType {
    return EVENT_TYPES.has(value);
}

const EVENT_PARSERS: Readonly<Record<EventType, (raw: Record<string, unknown>) => GameEvent>> = {
    [EVENT_TYPE.CALL_PROMPT]: parseCallPrompt,
    [EVENT_TYPE.DISCARD]: (raw) => discardSchema.parse(raw),
    [EVENT_TYPE.DORA_REVEALED]: (raw) => doraRevealedSchema.parse(raw),
    [EVENT_TYPE.DRAW]: (raw) => drawSchema.parse(raw),
    [EVENT_TYPE.DRAW_NOTICE]: (raw) => drawNoticeSchema.parse(raw),
    [EVENT_TYPE.ERROR]: (raw) => errorEventSchema.parse(raw),
    [EVENT_TYPE.FURITEN]: (raw) => furitenSchema.parse(raw),
    [EVENT_TYPE.GAME_END]: (raw) => gameEndSchema.parse(raw),
    [EVENT_TYPE.GAME_STARTED]: (raw) => gameStartedSchema.parse(raw),
    [EVENT_TYPE.MELD]: (raw) => meldSchema.parse(raw),
    [EVENT_TYPE.NUKI]: (raw) => nukiSchema.parse(raw),
    [EVENT_TYPE.PAO_ASSIGNED]: (raw) => paoAssignedSchema.parse(raw),
    [EVENT_TYPE.RIICHI_DECLARED]: (raw) => riichiDeclaredSchema.parse(raw),
    [EVENT_TYPE.ROUND_END]: parseRoundEnd,
    [EVENT_TYPE.ROUND_STARTED]: (raw) => roundStartedSchema.parse(raw),
    [EVENT_TYPE.TURN]: (raw) => turnSchema.parse(raw),
};

function parseGameEvent(raw: Record<string, unknown>, t: number): GameEvent {
    if (!isEventType(t)) {
        throw new Error(`Unknown game event type: EVENT_TYPE=${String(t)}`);
    }
    return EVENT_PARSERS[t](raw);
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

const EVENT_ARRIVALS: Readonly<Record<EventType, ArrivalClass>> = {
    [EVENT_TYPE.CALL_PROMPT]: { kind: "wait_opening" },
    [EVENT_TYPE.DISCARD]: { kind: "move", move: "discard", opensWait: false },
    [EVENT_TYPE.DORA_REVEALED]: OTHER_ARRIVAL,
    [EVENT_TYPE.DRAW]: { kind: "move", move: "draw", opensWait: true },
    [EVENT_TYPE.DRAW_NOTICE]: { kind: "move", move: "draw_notice", opensWait: false },
    [EVENT_TYPE.ERROR]: OTHER_ARRIVAL,
    [EVENT_TYPE.FURITEN]: OTHER_ARRIVAL,
    [EVENT_TYPE.GAME_END]: BOUNDARY_ARRIVAL,
    [EVENT_TYPE.GAME_STARTED]: BOUNDARY_ARRIVAL,
    [EVENT_TYPE.MELD]: { kind: "move", move: "meld", opensWait: false },
    [EVENT_TYPE.NUKI]: { kind: "move", move: "nuki", opensWait: false },
    [EVENT_TYPE.PAO_ASSIGNED]: OTHER_ARRIVAL,
    [EVENT_TYPE.RIICHI_DECLARED]: OTHER_ARRIVAL,
    [EVENT_TYPE.ROUND_END]: BOUNDARY_ARRIVAL,
    [EVENT_TYPE.ROUND_STARTED]: { kind: "boundary", newHand: true },
    [EVENT_TYPE.TURN]: { kind: "wait_opening" },
};

const SESSION_ARRIVALS: Readonly<Record<SessionMessageType, ArrivalClass>> = {
    [SESSION_MESSAGE_TYPE.ACHIEVEMENTS_UNLOCKED]: OTHER_ARRIVAL,
    [SESSION_MESSAGE_TYPE.CALL_CLOSED]: OTHER_ARRIVAL,
    [SESSION_MESSAGE_TYPE.DECISION_STEP]: OTHER_ARRIVAL,
    [SESSION_MESSAGE_TYPE.ERROR]: BOUNDARY_ARRIVAL,
    [SESSION_MESSAGE_TYPE.GAME_JOINED]: OTHER_ARRIVAL,
    [SESSION_MESSAGE_TYPE.GAME_RECONNECTED]: BOUNDARY_ARRIVAL,
    [SESSION_MESSAGE_TYPE.PONG]: OTHER_ARRIVAL,
    [SESSION_MESSAGE_TYPE.SEAT_CONTROL]: OTHER_ARRIVAL,
    [SESSION_MESSAGE_TYPE.START_CONFIRMED]: OTHER_ARRIVAL,
    [SESSION_MESSAGE_TYPE.STICKER]: OTHER_ARRIVAL,
};

export function arrivalClassOf(raw: Readonly<Record<string, unknown>>): ArrivalClass {
    const sessionType = raw[WIRE_KEY.SESSION_TYPE];
    if (typeof sessionType === "string") {
        return isSessionMessageType(sessionType) ? SESSION_ARRIVALS[sessionType] : OTHER_ARRIVAL;
    }
    const eventType = raw[WIRE_KEY.EVENT_TYPE];
    if (typeof eventType === "number") {
        return isEventType(eventType) ? EVENT_ARRIVALS[eventType] : OTHER_ARRIVAL;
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
