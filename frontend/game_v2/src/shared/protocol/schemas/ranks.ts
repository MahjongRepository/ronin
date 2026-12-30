import { RANK_CODES } from "@ronin/shared/rank-names";
import { z } from "zod/mini";

import { SESSION_MESSAGE_TYPE } from "@/shared/protocol/constants";
import { WIRE_KEY } from "@/shared/protocol/wire-keys";

const rankCodeSchema = z.enum(RANK_CODES);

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
        [WIRE_KEY.RANK_POINTS]: rankPointsSchema,
    }),
    z.transform((raw) => ({
        change: raw[WIRE_KEY.RANK_CHANGE],
        points: raw[WIRE_KEY.RANK_POINTS],
        rank: raw[WIRE_KEY.RANK],
    })),
);

export const rankedOptionsSchema = z.pipe(
    z.object({
        [WIRE_KEY.RANKED_SEATS]: z.array(rankedSeatSchema),
        [WIRE_KEY.RANK_OUTCOMES]: z.array(rankOutcomeSchema),
        [WIRE_KEY.RANK_POINTS]: rankPointsSchema,
    }),
    z.transform((raw) => ({
        seats: raw[WIRE_KEY.RANKED_SEATS],
        viewerStake: {
            outcomesByPlace: raw[WIRE_KEY.RANK_OUTCOMES],
            points: raw[WIRE_KEY.RANK_POINTS],
        },
    })),
);

const rankProgressSchema = z.pipe(
    z.object({
        [WIRE_KEY.RANK]: rankCodeSchema,
        [WIRE_KEY.RANK_NEEDED]: z.optional(rankPointsSchema),
        [WIRE_KEY.RANK_POINTS]: rankPointsSchema,
    }),
    z.transform((raw) => ({
        needed: raw[WIRE_KEY.RANK_NEEDED] ?? null,
        points: raw[WIRE_KEY.RANK_POINTS],
        rank: raw[WIRE_KEY.RANK],
    })),
);

export const rankedSettledSchema = z.pipe(
    z.object({
        [WIRE_KEY.RANK_AFTER]: rankProgressSchema,
        [WIRE_KEY.RANK_BEFORE]: rankProgressSchema,
        [WIRE_KEY.RANK_CHANGE]: rankChangeSchema,
        [WIRE_KEY.SESSION_TYPE]: z.literal(SESSION_MESSAGE_TYPE.RANKED_SETTLED),
    }),
    z.transform((raw) => ({
        after: raw[WIRE_KEY.RANK_AFTER],
        before: raw[WIRE_KEY.RANK_BEFORE],
        change: raw[WIRE_KEY.RANK_CHANGE],
        type: "ranked_settled" as const,
    })),
);

export function coversRankedSeats(ranked: RankedOptions | null, seatCount: number): boolean {
    if (ranked === null) {
        return true;
    }
    const { seats, viewerStake } = ranked;
    return seats.length === seatCount && viewerStake.outcomesByPlace.length === seatCount;
}

export type RankedOptions = z.output<typeof rankedOptionsSchema>;
export type RankedSettledMessage = z.output<typeof rankedSettledSchema>;
