import { gameLengthName } from "@/entities/table/lib/game-start-display";
import { type TableState } from "@/entities/table/model/types";
import { formatList, formatNumber, t } from "@/shared/i18n";
import { type RuleChanges } from "@/shared/protocol";

/** The rules a game is played under: null what its source does not tell, the timer each hand's full allowance. */
export interface GameRulesDisplay {
    readonly gameLength: string;
    readonly ruleChanges: string | null;
    readonly ruleset: string | null;
    readonly timer: { readonly turnSeconds: number; readonly bankSeconds: number } | null;
    readonly hints: boolean | null;
}

function changedRules(changes: RuleChanges): readonly string[] {
    return [
        changes.starting_score === undefined
            ? null
            : t("game.info.rule.starting_score", { points: formatNumber(changes.starting_score) }),
        changes.uma === undefined ? null : t("game.info.rule.uma", { uma: changes.uma }),
        changes.oka === undefined ? null : t("game.info.rule.oka"),
        changes.tobi === undefined ? null : t("game.info.rule.tobi"),
        changes.agariyame === undefined ? null : t("game.info.rule.agariyame"),
        changes.extra_round === undefined ? null : t("game.info.rule.extra_round"),
        changes.split_ties === undefined ? null : t("game.info.rule.split_ties"),
        changes.double_yakuman === undefined ? null : t("game.info.rule.double_yakuman"),
        changes.triple_ron_draw === undefined ? null : t("game.info.rule.triple_ron_draw"),
    ].filter((rule) => rule !== null);
}

function rulesetName(changes: RuleChanges | null, changed: readonly string[]): string | null {
    if (changes === null) {
        return null;
    }
    return changed.length === 0 ? t("game.info.ruleset_standard") : t("game.info.ruleset_custom");
}

export function gameRulesDisplay(
    table: TableState,
    timer: GameRulesDisplay["timer"],
): GameRulesDisplay | null {
    const gameLength = gameLengthName(table);
    const changed = changedRules(table.ruleChanges ?? {});
    return gameLength === null
        ? null
        : {
              gameLength,
              hints: table.options?.hints ?? null,
              ruleChanges: changed.length === 0 ? null : formatList(changed),
              ruleset: rulesetName(table.ruleChanges, changed),
              timer,
          };
}
