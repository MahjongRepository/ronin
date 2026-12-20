import { decode } from "@msgpack/msgpack";
import { CHARACTER_IDS } from "@ronin/shared/characters";
import { z } from "zod/mini";

import { gameModeOfStoredType } from "@/shared/game-mode";
import { GAME_TYPE, type GameType } from "@/shared/protocol/constants";

import { seatSchema } from "./common";

const observedStickerSchema = z.pipe(
    z.object({
        age_ms: z.int().check(z.minimum(0)),
        character: z.literal(CHARACTER_IDS),
        seat: seatSchema,
        sticker: z.int().check(z.minimum(1)),
    }),
    z.transform((raw) => ({
        ageMs: raw.age_ms,
        character: raw.character,
        seat: raw.seat,
        sticker: raw.sticker,
    })),
);

/** The game types the observe stream names by their stored string, the game start's `game_type`. */
const OBSERVED_GAME_TYPES: ReadonlyMap<string, GameType> = new Map([
    ["hanchan", GAME_TYPE.HANCHAN],
    ["sanma_hanchan", GAME_TYPE.HANCHAN],
    ["tonpusen", GAME_TYPE.TONPUSEN],
]);

const observeAnswerSchema = z.pipe(
    z
        .object({
            available_in_ms: z.int().check(z.minimum(0)),
            delay_ms: z.int().check(z.minimum(0)),
            ended: z.boolean(),
            game_type: z.string(),
            next: z.int().check(z.minimum(0)),
            players: z.array(z.string()),
            records: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
            stickers: z.array(observedStickerSchema),
        })
        .check(
            z.refine(
                (raw) => raw.players.length === gameModeOfStoredType(raw.game_type).seatCount,
                { message: "the observe answer does not name every seat of its game type's mode" },
            ),
        ),
    z.transform((raw) => ({
        availableInMs: raw.available_in_ms,
        delayMs: raw.delay_ms,
        ended: raw.ended,
        gameType: OBSERVED_GAME_TYPES.get(raw.game_type) ?? null,
        mode: gameModeOfStoredType(raw.game_type),
        next: raw.next,
        players: raw.players,
        records: raw.records,
        stickers: raw.stickers,
    })),
);

/**
 * One message of a game's observe stream (`docs/architecture.md`, Game client contract): the game's delay, type (null
 * for one this client does not know) and players East to North, the time left before its first records may be watched,
 * the cursor after what it carries, whether the stream has ended, its records as replay bytes, and the stickers seats
 * sent among them, each as old as the server had held it past its time to show.
 */
export type ObserveAnswer = z.output<typeof observeAnswerSchema>;

/** Decode an observe message; throws on bytes that are not one such map. */
export function decodeObserveAnswer(body: Uint8Array): ObserveAnswer {
    return observeAnswerSchema.parse(decode(body));
}
