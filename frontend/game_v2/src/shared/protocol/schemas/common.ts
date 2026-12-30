import { CHARACTER_IDS, DEFAULT_CHARACTER } from "@ronin/shared/characters";
import { z } from "zod/mini";

import { GAME_MODES, gameModeOf } from "@/shared/game-mode";
import {
    GAME_TYPE,
    MAX_SEATS,
    SEAT_CONTROL_REASON,
    WIRE_SCORE_DIVISOR,
} from "@/shared/protocol/constants";
import {
    type DecodedMeld,
    MAX_MELD_COMPACT,
    decodeMeldCompact,
} from "@/shared/protocol/decoders/meld";
import { WIRE_KEY } from "@/shared/protocol/wire-keys";

import { rankedOptionsSchema } from "./ranks";

// Tile ID: integer 0-135 (136-format tile encoding)
export const tileIdSchema = z.int().check(z.gte(0), z.lte(135));

export const tileTypeSchema = z.int().check(z.gte(0), z.lte(33));

/** The discards that leave waits an ordinary ron scores no yaku on: each tile kind, then those waits' kinds. */
export const noYakuDiscardsSchema = z.pipe(
    z.optional(z.array(z.tuple([tileTypeSchema, tileTypeSchema], tileTypeSchema))),
    z.transform((raw) => (raw ?? []).map(([discard, ...waits]) => ({ discard, waits }))),
);

export const seatSchema = z.int().check(z.gte(0), z.lte(MAX_SEATS - 1));

export const waitIdSchema = z.int().check(z.gte(0));

export const wallHashSchema = z.string().check(z.regex(/^[0-9a-f]{64}$/));

export const gameTypeSchema = z.union([
    z.literal(GAME_TYPE.HANCHAN),
    z.literal(GAME_TYPE.TONPUSEN),
]);

export const gameModeSchema = z.pipe(z.optional(z.int()), z.transform(gameModeOf));

/** The live wall's tiles left, as the server counts them. */
export const tilesRemainingSchema = z.int().check(z.gte(0));

/** A round's number within its wind, from 1 ("East 1"). */
export const roundInWindSchema = z.int().check(z.gte(1));

/** A meld in its compact (IMME) value, decoded as it parses: only a value the decoder can unpack parses. */
export const compactMeldSchema = z.pipe(
    z.int().check(z.gte(0), z.lte(MAX_MELD_COMPACT)),
    z.transform(decodeMeldCompact),
);

/** Whether every meld of a seat's list was called by that seat, as the server lists a seat's own melds. */
export function calledBy(melds: readonly DecodedMeld[], seat: number): boolean {
    return melds.every((meld) => meld.callerSeat === seat);
}

export function coversSeatsInOrder(
    entries: readonly { readonly seat: number }[],
    seatCount: number,
): boolean {
    return entries.length === seatCount && entries.every((entry, index) => entry.seat === index);
}

export function coversSeatsOfSomeMode(entries: readonly { readonly seat: number }[]): boolean {
    return GAME_MODES.some(({ seatCount }) => coversSeatsInOrder(entries, seatCount));
}

/** Whether a list names no seat twice, in whatever order (a game end's ranked standings, a double ron's winners). */
export function namesDistinctSeats(seats: readonly number[]): boolean {
    return new Set(seats).size === seats.length;
}

export const seatControlReasonSchema = z.union([
    z.literal(SEAT_CONTROL_REASON.LEFT),
    z.literal(SEAT_CONTROL_REASON.ABSENT),
]);

/** A discard as it lies in its river (`WIRE_KEY.DISCARDS` of a snapshot's seat, of a nagashi mangan's river). */
export const discardInfoSchema = z.pipe(
    z.object({
        [WIRE_KEY.RIICHI_DISCARD]: z.optional(z.boolean()),
        [WIRE_KEY.TSUMOGIRI]: z.optional(z.boolean()),
        [WIRE_KEY.TILE_ID]: tileIdSchema,
    }),
    z.transform((raw) => ({
        isRiichiDiscard: raw[WIRE_KEY.RIICHI_DISCARD] ?? false,
        isTsumogiri: raw[WIRE_KEY.TSUMOGIRI] ?? false,
        tileId: raw[WIRE_KEY.TILE_ID],
    })),
);

export const secondsSchema = z.number().check(z.gte(0));

export const wireScoreSchema = z.pipe(
    z.number(),
    z.transform((value) => value * WIRE_SCORE_DIVISOR),
);

/** A game setting's amount in wire score units: a whole, nonnegative number of them, as the server validates it. */
export const wireSettingAmountSchema = z.pipe(
    z.int().check(z.gte(0)),
    z.transform((value) => value * WIRE_SCORE_DIVISOR),
);

/** Whether a score map names every seat once and nothing else, as every map the server builds does. */
function namesEverySeat(rec: Readonly<Record<string, number>>): boolean {
    const seats = Object.keys(rec).map((_key, index) => ({ seat: index }));
    return coversSeatsOfSomeMode(seats) && seats.every(({ seat }) => String(seat) in rec);
}

/**
 * A score per seat keyed by the seat, wire values (250) back to real scores (25000), as a plain object so it
 * serializes. The server always sends every seat's, a zero included, so a map missing one does not parse rather than
 * reading the missing seat as zero.
 */
export const wireScoreMapSchema = z.pipe(
    z
        .record(z.string(), z.number())
        .check(z.refine(namesEverySeat, { message: "a score map does not name every seat" })),
    z.transform((rec) =>
        Object.fromEntries(
            Object.entries(rec).map(([key, value]) => [key, value * WIRE_SCORE_DIVISOR]),
        ),
    ),
);

// Player info: shared between game_started and game_reconnected events.
export const gamePlayerInfoSchema = z.pipe(
    z.object({
        [WIRE_KEY.AI_PLAYER]: z.int(),
        [WIRE_KEY.CHARACTER]: z.optional(z.literal(CHARACTER_IDS)),
        [WIRE_KEY.NAME]: z.string(),
        [WIRE_KEY.SEAT]: seatSchema,
        [WIRE_KEY.STAND_IN_REASON]: z.optional(seatControlReasonSchema),
    }),
    z.transform((raw) => ({
        aiStandIn: raw[WIRE_KEY.STAND_IN_REASON] ?? null,
        character: raw[WIRE_KEY.CHARACTER] ?? DEFAULT_CHARACTER,
        isAiPlayer: raw[WIRE_KEY.AI_PLAYER] !== 0,
        name: raw[WIRE_KEY.NAME],
        seat: raw[WIRE_KEY.SEAT],
    })),
);

export const gameOptionsSchema = z.pipe(
    z.object({
        [WIRE_KEY.HINTS]: z.boolean(),
        [WIRE_KEY.RANKED]: z.optional(rankedOptionsSchema),
        [WIRE_KEY.TEST_PLAY]: z.optional(z.boolean()),
    }),
    z.transform((raw) => ({
        hints: raw[WIRE_KEY.HINTS],
        ranked: raw[WIRE_KEY.RANKED] ?? null,
        testPlay: raw[WIRE_KEY.TEST_PLAY] ?? false,
    })),
);

const STANDARD_RULES_PROFILES: ReadonlySet<number> = new Set([5, 6, 8, 9]);

/** The rules a table changed from Ronin's own, each under its one other value. */
const ruleChangesSchema = z.strictObject({
    agariyame: z.optional(z.literal(false)),
    double_yakuman: z.optional(z.literal(false)),
    extra_round: z.optional(z.literal(false)),
    oka: z.optional(z.literal(false)),
    split_ties: z.optional(z.literal(true)),
    starting_score: z.optional(z.int().check(z.minimum(1))),
    tobi: z.optional(z.literal(false)),
    triple_ron_draw: z.optional(z.literal(true)),
    uma: z.optional(z.literal("30/10")),
});

export type RuleChanges = z.output<typeof ruleChangesSchema>;

/** A game's rules as what it changes from Ronin's own; null under an older ruleset or another one. */
export const gameSettingsSchema = z.pipe(
    z.strictObject({ id: z.int().check(z.minimum(1)), overrides: ruleChangesSchema }),
    z.transform(({ id, overrides }) => (STANDARD_RULES_PROFILES.has(id) ? overrides : null)),
);

/** The same changes on a live message, as pairs of a rule and its value; absent under Ronin's own rules. */
export const liveRuleChangesSchema = z.pipe(
    z.pipe(
        z.optional(z.array(z.tuple([z.string(), z.unknown()]))),
        z.transform((changes) => Object.fromEntries(changes ?? [])),
    ),
    z.pipe(
        ruleChangesSchema,
        z.transform((changes): RuleChanges | null => changes),
    ),
);

export const timerSettingsSchema = z.pipe(
    z.object({
        [WIRE_KEY.BANK_SECONDS]: secondsSchema,
        [WIRE_KEY.GAME_START_CONFIRM]: secondsSchema,
        [WIRE_KEY.MAX_BANK_SECONDS]: secondsSchema,
        [WIRE_KEY.ROUND_ADVANCE_TIMEOUT]: secondsSchema,
        [WIRE_KEY.BASE_TURN_SECONDS]: secondsSchema,
    }),
    z.transform((raw) => ({
        bankSeconds: raw[WIRE_KEY.BANK_SECONDS],
        baseTurnSeconds: raw[WIRE_KEY.BASE_TURN_SECONDS],
        gameStartConfirmSeconds: raw[WIRE_KEY.GAME_START_CONFIRM],
        maxBankSeconds: raw[WIRE_KEY.MAX_BANK_SECONDS],
        roundAdvanceTimeoutSeconds: raw[WIRE_KEY.ROUND_ADVANCE_TIMEOUT],
    })),
);
