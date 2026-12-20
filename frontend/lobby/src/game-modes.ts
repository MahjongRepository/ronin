import { type MessageKey } from "@/i18n";

export const BOT_LEVELS = ["medium", "hard"] as const;

export type BotLevel = (typeof BOT_LEVELS)[number];

interface GameModeShape {
    readonly badgeKey: MessageKey | null;
    readonly gameType: string;
    readonly labelKey: MessageKey;
    readonly roomMode: string | undefined;
    readonly seatCount: number;
    readonly standbyBotLevels: readonly BotLevel[];
}

export const FOUR_PLAYER = {
    badgeKey: null,
    gameType: "hanchan",
    labelKey: "game_type.hanchan",
    roomMode: undefined,
    seatCount: 4,
    standbyBotLevels: BOT_LEVELS,
} as const satisfies GameModeShape;

export const SANMA = {
    badgeKey: "game_type.sanma_hanchan",
    gameType: "sanma_hanchan",
    labelKey: "game_type.sanma_hanchan",
    roomMode: "sanma",
    seatCount: 3,
    standbyBotLevels: ["medium"],
} as const satisfies GameModeShape;

export const GAME_MODES = [FOUR_PLAYER, SANMA] as const;

export type GameMode = (typeof GAME_MODES)[number];

export function gameModeOfType(gameType: string | null): GameMode | null {
    return GAME_MODES.find((mode) => mode.gameType === gameType) ?? null;
}

export function gameModeOfRoom(roomMode: unknown): GameMode | null {
    return GAME_MODES.find((mode) => mode.roomMode === roomMode) ?? null;
}
