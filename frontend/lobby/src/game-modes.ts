import { type MessageKey } from "@/i18n";

export const BOT_LEVELS = ["medium", "hard"] as const;

export type BotLevel = (typeof BOT_LEVELS)[number];

interface GameModeShape {
    readonly badgeKey: MessageKey | null;
    readonly botCountsKey: string;
    readonly gameType: string;
    readonly labelKey: MessageKey;
    readonly playersKey: MessageKey;
    readonly roomMode: string | undefined;
    readonly seatCount: number;
}

export const FOUR_PLAYER = {
    badgeKey: null,
    botCountsKey: "bots_available",
    gameType: "hanchan",
    labelKey: "game_type.hanchan",
    playersKey: "game_mode.four_players",
    roomMode: undefined,
    seatCount: 4,
} as const satisfies GameModeShape;

export const SANMA = {
    badgeKey: "game_type.sanma_hanchan",
    botCountsKey: "sanma_bots_available",
    gameType: "sanma_hanchan",
    labelKey: "game_type.sanma_hanchan",
    playersKey: "game_mode.three_players",
    roomMode: "sanma",
    seatCount: 3,
} as const satisfies GameModeShape;

export const GAME_MODES = [FOUR_PLAYER, SANMA] as const;

export type GameMode = (typeof GAME_MODES)[number];

export function gameModeOfType(gameType: string | null): GameMode | null {
    return GAME_MODES.find((mode) => mode.gameType === gameType) ?? null;
}

export function gameModeOfRoom(roomMode: unknown): GameMode | null {
    return GAME_MODES.find((mode) => mode.roomMode === roomMode) ?? null;
}
