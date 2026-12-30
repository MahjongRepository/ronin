import { z } from "zod/mini";

import { SESSION_MESSAGE_TYPE } from "@/shared/protocol/constants";
import { WIRE_KEY } from "@/shared/protocol/wire-keys";

const rankCodeSchema = z.enum(["2k", "1k", "1d", "2d", "3d", "4d", "5d", "6d", "7d"]);

const rankPointsSchema = z.int().check(z.gte(0));

const rankChangeSchema = z.pipe(
    z.optional(z.enum(["up", "down"])),
    z.transform((change) => change ?? null),
);

const rankedSeatSchema = z.union([
    z.pipe(
        z.object({ [WIRE_KEY.RANK]: rankCodeSchema }),
        z.transform((raw) => ({ kind: "person" as const, rank: raw[WIRE_KEY.RANK] })),
    ),
    z.pipe(
        z.object({ [WIRE_KEY.BOT_LEVEL]: z.enum(["easy", "medium"]) }),
        z.transform((raw) => ({ kind: "bot" as const, level: raw[WIRE_KEY.BOT_LEVEL] })),
    ),
]);

const rankOutcomeSchema = z.pipe(
    z.object({
        [WIRE_KEY.RANK]: rankCodeSchema,
        [WIRE_KEY.RANK_CHANGE]: rankChangeSchema,
        [WIRE_KEY.RANK_TOTAL]: rankPointsSchema,
    }),
    z.transform((raw) => ({
        change: raw[WIRE_KEY.RANK_CHANGE],
        rank: raw[WIRE_KEY.RANK],
        total: raw[WIRE_KEY.RANK_TOTAL],
    })),
);

const rankedSeatsSchema = z.array(rankedSeatSchema);

export const rankedOptionsSchema = z.union([
    z.pipe(
        z.object({
            [WIRE_KEY.RANKED_AS_GUEST]: z.literal(true),
            [WIRE_KEY.RANKED_SEATS]: rankedSeatsSchema,
        }),
        z.transform((raw) => ({
            seats: raw[WIRE_KEY.RANKED_SEATS],
            viewerStake: { kind: "guest" as const },
        })),
    ),
    z.pipe(
        z.object({
            [WIRE_KEY.RANKED_SEATS]: rankedSeatsSchema,
            [WIRE_KEY.RANK_OUTCOMES]: z.array(rankOutcomeSchema),
            [WIRE_KEY.RANK_TOTAL]: rankPointsSchema,
        }),
        z.transform((raw) => ({
            seats: raw[WIRE_KEY.RANKED_SEATS],
            viewerStake: {
                kind: "account" as const,
                outcomesByPlace: raw[WIRE_KEY.RANK_OUTCOMES],
                total: raw[WIRE_KEY.RANK_TOTAL],
            },
        })),
    ),
]);

const rankProgressSchema = z.pipe(
    z
        .object({
            [WIRE_KEY.RANK]: rankCodeSchema,
            [WIRE_KEY.RANK_BAR_END]: z.optional(rankPointsSchema),
            [WIRE_KEY.RANK_BAR_START]: z.optional(rankPointsSchema),
            [WIRE_KEY.RANK_TOTAL]: rankPointsSchema,
        })
        .check(
            z.refine(
                (raw) =>
                    (raw[WIRE_KEY.RANK_BAR_START] === undefined) ===
                    (raw[WIRE_KEY.RANK_BAR_END] === undefined),
                { message: "the rank's bar has one end without the other" },
            ),
        ),
    z.transform((raw) => {
        const { [WIRE_KEY.RANK_BAR_END]: end, [WIRE_KEY.RANK_BAR_START]: start } = raw;
        return {
            bar: start === undefined || end === undefined ? null : { end, start },
            rank: raw[WIRE_KEY.RANK],
            total: raw[WIRE_KEY.RANK_TOTAL],
        };
    }),
);

const rankNextStepSchema = z.pipe(
    z.object({
        [WIRE_KEY.RANK]: rankCodeSchema,
        [WIRE_KEY.RANK_FIRST_PAYS]: rankPointsSchema,
        [WIRE_KEY.RANK_POINTS_MISSING]: rankPointsSchema,
        [WIRE_KEY.RANK_WORST_PLACE]: z.optional(z.int().check(z.gte(1))),
    }),
    z.transform((raw) => ({
        firstPays: raw[WIRE_KEY.RANK_FIRST_PAYS],
        pointsMissing: raw[WIRE_KEY.RANK_POINTS_MISSING],
        rank: raw[WIRE_KEY.RANK],
        worstPlace: raw[WIRE_KEY.RANK_WORST_PLACE] ?? null,
    })),
);

export const rankedSettledSchema = z.pipe(
    z.object({
        [WIRE_KEY.RANK_AFTER]: rankProgressSchema,
        [WIRE_KEY.RANK_BEFORE]: rankProgressSchema,
        [WIRE_KEY.RANK_CHANGE]: rankChangeSchema,
        [WIRE_KEY.RANK_NEXT_STEP]: z.optional(rankNextStepSchema),
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.RANKED_SETTLED),
    }),
    z.transform((raw) => ({
        after: raw[WIRE_KEY.RANK_AFTER],
        before: raw[WIRE_KEY.RANK_BEFORE],
        change: raw[WIRE_KEY.RANK_CHANGE],
        nextStep: raw[WIRE_KEY.RANK_NEXT_STEP] ?? null,
        type: "ranked_settled" as const,
    })),
);

export function coversRankedSeats(ranked: RankedOptions | null, seatCount: number): boolean {
    if (ranked === null) {
        return true;
    }
    const { seats, viewerStake } = ranked;
    return (
        seats.length === seatCount &&
        (viewerStake.kind === "guest" || viewerStake.outcomesByPlace.length === seatCount)
    );
}

export type RankCode = z.output<typeof rankCodeSchema>;
export type RankedOptions = z.output<typeof rankedOptionsSchema>;
export type RankedSettledMessage = z.output<typeof rankedSettledSchema>;
