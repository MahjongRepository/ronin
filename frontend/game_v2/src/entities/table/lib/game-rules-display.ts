import { gameLengthName } from "@/entities/table/lib/game-start-display";
import { type TableState } from "@/entities/table/model/types";

/** The rules a game is played under: null what its source does not tell, the timer each hand's full allowance. */
export interface GameRulesDisplay {
    readonly gameLength: string;
    readonly hasStandardRules: boolean;
    readonly timer: { readonly turnSeconds: number; readonly bankSeconds: number } | null;
    readonly hints: boolean | null;
}

export function gameRulesDisplay(
    table: TableState,
    timer: GameRulesDisplay["timer"],
): GameRulesDisplay | null {
    const gameLength = gameLengthName(table);
    return gameLength === null
        ? null
        : {
              gameLength,
              hasStandardRules: table.hasStandardRules,
              hints: table.options?.hints ?? null,
              timer,
          };
}
