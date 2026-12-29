import { CHARACTER_IDS } from "@ronin/shared/characters";
import { z } from "zod/mini";

import { assertNever } from "@/shared/lib";
import { SESSION_MESSAGE_TYPE, type SessionMessageType } from "@/shared/protocol/constants";
import { WIRE_KEY } from "@/shared/protocol/wire-keys";

import { seatControlReasonSchema, seatSchema, secondsSchema, waitIdSchema } from "./common";

// --- Session Error ---

/** A session error; a rate limit names the wait id the refused game action echoed, when it had a readable one. */
const sessionErrorSchema = z.pipe(
    z.object({
        [WIRE_KEY.SESSION_ERROR_CODE]: z.string(),
        [WIRE_KEY.SESSION_ERROR_MESSAGE]: z.string(),
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.ERROR),
        [WIRE_KEY.WAIT_ID]: z.optional(waitIdSchema),
    }),
    z.transform((raw) => ({
        code: raw[WIRE_KEY.SESSION_ERROR_CODE],
        message: raw[WIRE_KEY.SESSION_ERROR_MESSAGE],
        type: "session_error" as const,
        waitId: raw[WIRE_KEY.WAIT_ID] ?? null,
    })),
);

/**
 * The server's answer to an accepted JOIN_GAME: the connection holds the seat, ahead of anything the game sends it,
 * and the pending game waits for its players at most `WIRE_KEY.PENDING_GAME_TIMEOUT` seconds before it starts.
 */
const gameJoinedSchema = z.pipe(
    z.object({
        [WIRE_KEY.PENDING_GAME_TIMEOUT]: secondsSchema,
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.GAME_JOINED),
    }),
    z.transform((raw) => ({
        pendingGameSeconds: raw[WIRE_KEY.PENDING_GAME_TIMEOUT],
        type: "game_joined" as const,
    })),
);

/**
 * A seat changing hands, live as a replay's seat control line records it, so it parses into the same shapes: an AI
 * player stands in for the seat's human (`WIRE_KEY.SEAT_CONTROL_REASON` says why), or without `WIRE_KEY.SEAT_CONTROL_REASON`, the human takes it back.
 */
const seatControlSchema = z.pipe(
    z.object({
        [WIRE_KEY.SEAT_CONTROL_REASON]: z.optional(seatControlReasonSchema),
        [WIRE_KEY.SEAT]: seatSchema,
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.SEAT_CONTROL),
    }),
    z.transform((raw) => {
        const reason = raw[WIRE_KEY.SEAT_CONTROL_REASON];
        return reason === undefined
            ? { seat: raw[WIRE_KEY.SEAT], type: "human_return" as const }
            : { reason, seat: raw[WIRE_KEY.SEAT], type: "ai_replacement" as const };
    }),
);

/**
 * The seat's call prompt closed ahead of the call's outcome: its own answer timed out, or the call settled without it
 * while the server holds the outcome back. It names no claim, so the table shows nothing until the outcome arrives.
 */
const callClosedSchema = z.pipe(
    z.object({
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.CALL_CLOSED),
    }),
    z.transform(() => ({ type: "call_closed" as const })),
);

const startConfirmedSchema = z.pipe(
    z.object({
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.START_CONFIRMED),
    }),
    z.transform(() => ({ type: "start_confirmed" as const })),
);

const decisionStepSchema = z.pipe(
    z.object({
        [WIRE_KEY.BANK_SECONDS]: secondsSchema,
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.DECISION_STEP),
        [WIRE_KEY.WAIT_ID]: waitIdSchema,
    }),
    z.transform((raw) => ({
        bankSeconds: raw[WIRE_KEY.BANK_SECONDS],
        type: "decision_step" as const,
        waitId: raw[WIRE_KEY.WAIT_ID],
    })),
);

/**
 * A seated player's sticker, shown to every seat. A sticker id this client does not know still parses and shows as
 * nothing, so a newer server's added sticker of a known character never costs the client its step.
 */
const stickerSchema = z.pipe(
    z.object({
        [WIRE_KEY.CHARACTER]: z.literal(CHARACTER_IDS),
        [WIRE_KEY.SEAT]: seatSchema,
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.STICKER),
        [WIRE_KEY.STICKER]: z.int().check(z.gte(1)),
    }),
    z.transform((raw) => ({
        character: raw[WIRE_KEY.CHARACTER],
        seat: raw[WIRE_KEY.SEAT],
        sticker: raw[WIRE_KEY.STICKER],
        type: "sticker" as const,
    })),
);

/** What the finished game unlocked for this player, sent once its result is stored, so after the game's end. */
const achievementsUnlockedSchema = z.pipe(
    z.object({
        [WIRE_KEY.ACHIEVEMENTS]: z.array(
            z.pipe(
                z.object({
                    [WIRE_KEY.ACHIEVEMENT_ID]: z.int().check(z.gte(1)),
                    [WIRE_KEY.ACHIEVEMENT_TIER]: z.enum(["bronze", "silver", "gold"]),
                }),
                z.transform((raw) => ({
                    id: raw[WIRE_KEY.ACHIEVEMENT_ID],
                    tier: raw[WIRE_KEY.ACHIEVEMENT_TIER],
                })),
            ),
        ),
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.ACHIEVEMENTS_UNLOCKED),
    }),
    z.transform((raw) => ({
        achievements: raw[WIRE_KEY.ACHIEVEMENTS],
        type: "achievements_unlocked" as const,
    })),
);

// --- Dispatch ---

export type SessionErrorMessage = z.output<typeof sessionErrorSchema>;
export type GameJoinedMessage = z.output<typeof gameJoinedSchema>;
export type SeatControlMessage = z.output<typeof seatControlSchema>;
export type CallClosedMessage = z.output<typeof callClosedSchema>;
export type StartConfirmedMessage = z.output<typeof startConfirmedSchema>;
export type DecisionStepMessage = z.output<typeof decisionStepSchema>;
export type StickerMessage = z.output<typeof stickerSchema>;
export type AchievementsUnlockedMessage = z.output<typeof achievementsUnlockedSchema>;

export type SessionMessage =
    | SessionErrorMessage
    | GameJoinedMessage
    | SeatControlMessage
    | CallClosedMessage
    | StartConfirmedMessage
    | DecisionStepMessage
    | StickerMessage
    | AchievementsUnlockedMessage
    | UnknownSessionMessage;

/** A session message of a type this client does not know, which it skips. */
export interface UnknownSessionMessage {
    readonly type: "unknown_session";
    readonly sessionType: string;
}

const SESSION_MESSAGE_TYPES: ReadonlySet<string> = new Set(Object.values(SESSION_MESSAGE_TYPE));

export function isSessionMessageType(value: string): value is SessionMessageType {
    return SESSION_MESSAGE_TYPES.has(value);
}

export function parseSessionMessage(raw: Record<string, unknown>): SessionMessage {
    const { [WIRE_KEY.SESSION_TYPE]: type } = raw;
    if (typeof type !== "string") {
        throw new Error(`Unknown session message type: SESSION_TYPE=${String(type)}`);
    }
    if (!isSessionMessageType(type)) {
        return { sessionType: type, type: "unknown_session" };
    }
    switch (type) {
        case SESSION_MESSAGE_TYPE.ERROR: {
            return sessionErrorSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.GAME_JOINED: {
            return gameJoinedSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.SEAT_CONTROL: {
            return seatControlSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.CALL_CLOSED: {
            return callClosedSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.START_CONFIRMED: {
            return startConfirmedSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.DECISION_STEP: {
            return decisionStepSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.STICKER: {
            return stickerSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.ACHIEVEMENTS_UNLOCKED: {
            return achievementsUnlockedSchema.parse(raw);
        }
        case SESSION_MESSAGE_TYPE.PONG:
        case SESSION_MESSAGE_TYPE.GAME_RECONNECTED: {
            return { sessionType: type, type: "unknown_session" };
        }
        default: {
            return assertNever(type);
        }
    }
}
