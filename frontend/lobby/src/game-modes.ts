import { type TileFace } from "@ronin/shared/tile-faces";

import { type MessageKey } from "@/i18n";

export const BOT_LEVELS = ["easy", "medium", "hard"] as const;

export type BotLevel = (typeof BOT_LEVELS)[number];

export const BOT_RANK_NAMES: Readonly<Record<BotLevel, MessageKey>> = {
    easy: "lobby.action.easy_bots_rank",
    hard: "lobby.action.hard_bots_rank",
    medium: "lobby.action.medium_bots_rank",
};

export const GAME_LENGTHS = ["hanchan", "tonpusen"] as const;

export type GameLength = (typeof GAME_LENGTHS)[number];

export type LengthChoice = GameLength | null;

export const HANCHAN: GameLength = "hanchan";

export const TONPUSEN: GameLength = "tonpusen";

export const GAME_LENGTH_NAMES: Readonly<Record<GameLength, MessageKey>> = {
    hanchan: "game_type.hanchan",
    tonpusen: "game_type.tonpusen",
};

interface GameModeShape {
    readonly botCountsKey: string;
    readonly gameType: string;
    readonly gameTypes: Readonly<Record<GameLength, string>>;
    readonly hasTournaments: boolean;
    readonly playersKey: MessageKey;
    readonly roomMode: string | undefined;
    readonly seatCount: number;
    readonly takesRules: boolean;
    readonly unusedFaces: readonly TileFace[];
}

export const FOUR_PLAYER = {
    botCountsKey: "bots_available",
    gameType: "hanchan",
    gameTypes: { hanchan: "hanchan", tonpusen: "tonpusen" },
    hasTournaments: true,
    playersKey: "game_mode.four_players",
    roomMode: undefined,
    seatCount: 4,
    takesRules: true,
    unusedFaces: [],
} as const satisfies GameModeShape;

export const SANMA = {
    botCountsKey: "sanma_bots_available",
    gameType: "sanma_hanchan",
    gameTypes: { hanchan: "sanma_hanchan", tonpusen: "sanma_tonpusen" },
    hasTournaments: false,
    playersKey: "game_mode.three_players",
    roomMode: "sanma",
    seatCount: 3,
    takesRules: false,
    unusedFaces: ["2m", "3m", "4m", "5m", "6m", "7m", "8m"],
} as const satisfies GameModeShape;

export const GAME_MODES = [FOUR_PLAYER, SANMA] as const;

export type GameMode = (typeof GAME_MODES)[number];

export function gameModeOfType(gameType: string | null): GameMode | null {
    return (
        GAME_MODES.find((mode) =>
            GAME_LENGTHS.some((length) => mode.gameTypes[length] === gameType),
        ) ?? null
    );
}

export function gameLengthOfType(gameType: string): GameLength | null {
    return (
        GAME_LENGTHS.find((length) =>
            GAME_MODES.some((mode) => mode.gameTypes[length] === gameType),
        ) ?? null
    );
}

export function gameLengthNamed(value: string | null): LengthChoice {
    return GAME_LENGTHS.find((length) => length === value) ?? null;
}

export function gameModeOfRoom(roomMode: unknown): GameMode | null {
    return GAME_MODES.find((mode) => mode.roomMode === roomMode) ?? null;
}
