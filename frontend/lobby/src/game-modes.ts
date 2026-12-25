import { type TileFace } from "@ronin/shared/tile-faces";

import { type MessageKey } from "@/i18n";

export const BOT_LEVELS = ["medium", "hard"] as const;

export type BotLevel = (typeof BOT_LEVELS)[number];

interface GameModeShape {
    readonly botCountsKey: string;
    readonly gameType: string;
    readonly hasTournaments: boolean;
    readonly lengthKey: MessageKey;
    readonly playersKey: MessageKey;
    readonly roomMode: string | undefined;
    readonly seatCount: number;
    readonly unusedFaces: readonly TileFace[];
}

export const FOUR_PLAYER = {
    botCountsKey: "bots_available",
    gameType: "hanchan",
    hasTournaments: true,
    lengthKey: "game_type.hanchan",
    playersKey: "game_mode.four_players",
    roomMode: undefined,
    seatCount: 4,
    unusedFaces: [],
} as const satisfies GameModeShape;

export const SANMA = {
    botCountsKey: "sanma_bots_available",
    gameType: "sanma_hanchan",
    hasTournaments: false,
    lengthKey: "game_type.hanchan",
    playersKey: "game_mode.three_players",
    roomMode: "sanma",
    seatCount: 3,
    unusedFaces: ["2m", "3m", "4m", "5m", "6m", "7m", "8m"],
} as const satisfies GameModeShape;

export const GAME_MODES = [FOUR_PLAYER, SANMA] as const;

export type GameMode = (typeof GAME_MODES)[number];

export function gameModeOfType(gameType: string | null): GameMode | null {
    return GAME_MODES.find((mode) => mode.gameType === gameType) ?? null;
}

export function gameModeOfRoom(roomMode: unknown): GameMode | null {
    return GAME_MODES.find((mode) => mode.roomMode === roomMode) ?? null;
}
