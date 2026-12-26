import { GAME_LENGTH_NAMES, type GameLength, gameLengthOfType } from "@/game-modes";
import { type MessageKey } from "@/i18n";

export function gameTypeNameKey(gameType: string): MessageKey | null {
    const length = gameLengthOfType(gameType);
    return length === null ? null : GAME_LENGTH_NAMES[length];
}

const LAST_WINDS: Readonly<Record<GameLength, string>> = { hanchan: "南", tonpusen: "東" };

export function gameTypeWind(gameType: string): string | null {
    const length = gameLengthOfType(gameType);
    return length === null ? null : LAST_WINDS[length];
}
