import { type TemplateResult, html, nothing } from "lit-html";

import { type GameRulesDisplay } from "@/entities/table/lib/game-rules-display";
import { type MessageKey, t } from "@/shared/i18n";

function RuleRow(name: MessageKey, value: string): TemplateResult {
    return html`<dt>${t(name)}</dt><dd>${value}</dd>`;
}

export function GameRules({
    gameLength,
    hints,
    ruleChanges,
    ruleset,
    timer,
}: GameRulesDisplay): TemplateResult {
    return html`<dl class="game-rules">
        ${ruleset === null ? nothing : RuleRow("game.info.ruleset", ruleset)}
        ${RuleRow("game.info.game_type", gameLength)}
        ${
            timer === null
                ? nothing
                : RuleRow(
                      "game.info.timer",
                      t("game.info.timer_value", {
                          bank: timer.bankSeconds,
                          turn: timer.turnSeconds,
                      }),
                  )
        }
        ${hints === null ? nothing : RuleRow("game.info.hints", t(hints ? "game.info.hints_on" : "game.info.hints_off"))}
        ${
            ruleChanges === null
                ? nothing
                : html`<dt>${t("game.info.rule_changes")}</dt><dd class="game-rules__changes">${ruleChanges}</dd>`
        }
    </dl>`;
}
