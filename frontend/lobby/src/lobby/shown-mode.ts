import { localStore } from "@ronin/shared/local-store";

import { FOUR_PLAYER, GAME_MODES, type GameMode } from "@/game-modes";

export const shownModeStore = localStore<GameMode["gameType"]>(
    "ronin.v2.home-mode",
    (stored) =>
        GAME_MODES.find((mode) => mode.gameType === stored)?.gameType ?? FOUR_PLAYER.gameType,
    FOUR_PLAYER.gameType,
);

export function loadShownMode(): GameMode {
    const gameType = shownModeStore.load();
    return GAME_MODES.find((mode) => mode.gameType === gameType) ?? FOUR_PLAYER;
}
