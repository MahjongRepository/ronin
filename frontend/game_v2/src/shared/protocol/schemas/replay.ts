import { z } from "zod/mini";

import { GAME_MODES } from "@/shared/game-mode";
import { EVENT_TYPE, REPLAY_LINE_TYPE } from "@/shared/protocol/constants";
import { WIRE_KEY } from "@/shared/protocol/wire-keys";

import {
    seatControlReasonSchema,
    seatSchema,
    tileIdSchema,
    tilesRemainingSchema,
    wallHashSchema,
} from "./common";
import { drawSchema } from "./events";
import { type ParsedServerMessage, parseRecordedMessage } from "./message";

const recordedDrawSchema = z.pipe(
    z.intersection(drawSchema, z.object({ [WIRE_KEY.TILES_REMAINING]: tilesRemainingSchema })),
    z.transform(({ [WIRE_KEY.TILES_REMAINING]: tilesRemaining, ...draw }) => ({
        ...draw,
        source: "replay" as const,
        tilesRemaining,
    })),
);

export type RecordedDrawEvent = z.output<typeof recordedDrawSchema>;

const aiReplacementSchema = z.pipe(
    z.object({
        [WIRE_KEY.AI_PLAYER]: z.literal(1),
        [WIRE_KEY.SEAT_CONTROL_REASON]: seatControlReasonSchema,
        [WIRE_KEY.SEAT]: seatSchema,
        [WIRE_KEY.EVENT_TYPE]: z.literal(REPLAY_LINE_TYPE.SEAT_CONTROL),
    }),
    z.transform((raw) => ({
        reason: raw[WIRE_KEY.SEAT_CONTROL_REASON],
        seat: raw[WIRE_KEY.SEAT],
        type: "ai_replacement" as const,
    })),
);

const humanReturnSchema = z.pipe(
    z.object({
        [WIRE_KEY.AI_PLAYER]: z.literal(0),
        [WIRE_KEY.SEAT]: seatSchema,
        [WIRE_KEY.EVENT_TYPE]: z.literal(REPLAY_LINE_TYPE.SEAT_CONTROL),
    }),
    z.transform((raw) => ({
        seat: raw[WIRE_KEY.SEAT],
        type: "human_return" as const,
    })),
);

const seedSchema = z.string().check(z.regex(/^[0-9a-f]{192}$/));

const STANDARD_RULES_PROFILES: ReadonlySet<number> = new Set([5, 6, 8, 9]);

const viewingSettingsShape = {
    [WIRE_KEY.HAS_AKADORA]: z.boolean(),
    [WIRE_KEY.GAME_SETTINGS]: z.strictObject({
        id: z.int().check(z.minimum(1)),
        overrides: z.record(z.string(), z.unknown()),
    }),
    [WIRE_KEY.RNG_VERSION]: z.string(),
};

/**
 * Where replay records come from: a saved game's archive, which must hold its seed, or the delayed stream of a game
 * being played, which never carries it.
 */
export type ReplayOrigin = "archive" | "observe";

const VIEWING_SETTINGS_SCHEMAS = {
    archive: z.object({ ...viewingSettingsShape, [WIRE_KEY.SEED]: seedSchema }),
    observe: z.object({ ...viewingSettingsShape, [WIRE_KEY.SEED]: z.optional(seedSchema) }),
} as const;

const TILE_COPIES = 4;

function isWholeWall(wall: readonly number[]): boolean {
    return (
        new Set(wall).size === wall.length &&
        GAME_MODES.some(({ tileKinds }) => wall.length === tileKinds.length * TILE_COPIES)
    );
}

const wallSchema = z.array(tileIdSchema).check(
    z.refine(isWholeWall, {
        message: "a wall does not hold every tile of a game mode once",
    }),
);

const storedWallSchema = z
    .object({
        [WIRE_KEY.WALL]: z.optional(wallSchema),
        [WIRE_KEY.WALL_HASH]: z.optional(wallHashSchema),
        [WIRE_KEY.WALL_SALT]: z.optional(z.string().check(z.regex(/^[0-9a-f]{32}$/))),
    })
    .check(
        z.refine(
            ({ [WIRE_KEY.WALL]: wall, [WIRE_KEY.WALL_HASH]: hash, [WIRE_KEY.WALL_SALT]: salt }) =>
                (salt === undefined) === (wall === undefined) &&
                (hash === undefined) === (wall === undefined),
            { message: "a stored deal holds its wall, salt and hash, or none of them" },
        ),
    );

export type AiReplacementLine = z.output<typeof aiReplacementSchema>;
export type HumanReturnLine = z.output<typeof humanReturnSchema>;
export type SeatControlLine = AiReplacementLine | HumanReturnLine;

export type ReplayLine = ParsedServerMessage | RecordedDrawEvent | SeatControlLine;

export type ReplayLineParseResult = [Error, null] | [null, ReplayLine];

/** Dispatch on `WIRE_KEY.AI_PLAYER` by hand: Zod's discriminatedUnion does not work with `.transform()`. */
function parseSeatControl(raw: Record<string, unknown>): SeatControlLine {
    const { [WIRE_KEY.AI_PLAYER]: ai } = raw;
    switch (ai) {
        case 1: {
            return aiReplacementSchema.parse(raw);
        }
        case 0: {
            return humanReturnSchema.parse(raw);
        }
        default: {
            throw new Error(`Unknown seat control: AI_PLAYER=${String(ai)}`);
        }
    }
}

/** A recorded message as the replay needs it: a deal records every seat's hand, since a replay shows them all. */
function recordedMessage(raw: Record<string, unknown>): ReplayLineParseResult {
    const parsed = parseRecordedMessage(raw);
    const [, message] = parsed;
    if (message?.type === "round_started" && message.players.some(({ tiles }) => tiles === null)) {
        return [
            new Error("Failed to parse deal EVENT_TYPE=9: it does not record every seat's hand"),
            null,
        ];
    }
    return parsed;
}

function storedDeal(raw: Record<string, unknown>): ReplayLineParseResult {
    const stored = storedWallSchema.parse(raw);
    const parsed = recordedMessage(raw);
    const [error, message] = parsed;
    return error === null && message.type === "round_started"
        ? [
              null,
              {
                  ...message,
                  wall: stored[WIRE_KEY.WALL] ?? null,
                  wallSalt: stored[WIRE_KEY.WALL_SALT] ?? null,
              },
          ]
        : parsed;
}

/**
 * Parse one replay event line: a game event, or a replay-only line the live socket never sends. A game start from the
 * archive must carry its seed; one from the observe stream may lack it.
 */
export function parseReplayLine(
    raw: Record<string, unknown>,
    origin: ReplayOrigin,
): ReplayLineParseResult {
    try {
        switch (raw[WIRE_KEY.EVENT_TYPE]) {
            case EVENT_TYPE.DRAW: {
                return [null, recordedDrawSchema.parse(raw)];
            }
            case REPLAY_LINE_TYPE.SEAT_CONTROL: {
                return [null, parseSeatControl(raw)];
            }
            case EVENT_TYPE.GAME_STARTED: {
                const viewing = VIEWING_SETTINGS_SCHEMAS[origin].parse(raw);
                const parsed = recordedMessage(raw);
                const [error, message] = parsed;
                return error === null && message.type === "game_started"
                    ? [
                          null,
                          {
                              ...message,
                              hasAkadora: viewing[WIRE_KEY.HAS_AKADORA],
                              hasStandardRules: STANDARD_RULES_PROFILES.has(
                                  viewing[WIRE_KEY.GAME_SETTINGS].id,
                              ),
                          },
                      ]
                    : parsed;
            }
            case EVENT_TYPE.ROUND_STARTED: {
                return origin === "archive" ? storedDeal(raw) : recordedMessage(raw);
            }
            default: {
                return recordedMessage(raw);
            }
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return [
            new Error(
                `Failed to parse replay line EVENT_TYPE=${raw[WIRE_KEY.EVENT_TYPE]}: ${message}`,
                {
                    cause: error,
                },
            ),
            null,
        ];
    }
}
