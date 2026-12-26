import { describe, expect, it } from "vitest";

import { observeSeatingDisplay } from "@/entities/table";
import { FOUR_PLAYER, SANMA } from "@/shared/game-mode";
import { GAME_TYPE } from "@/shared/protocol";

describe("observeSeatingDisplay", () => {
    it("names a tonpuu in both modes, and a sanma hanchan by its mode alone", () => {
        const names = [
            observeSeatingDisplay([], FOUR_PLAYER, GAME_TYPE.TONPUSEN),
            observeSeatingDisplay([], SANMA, GAME_TYPE.TONPUSEN),
            observeSeatingDisplay([], SANMA, GAME_TYPE.HANCHAN),
        ].map(({ gameType }) => gameType);

        expect(names).toEqual(["Tonpuu", "Sanma · Tonpuu", "Sanma"]);
    });
});
