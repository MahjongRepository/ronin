import { CloseIcon } from "@ronin/shared/settings-frame";
import { type TemplateResult, html, nothing } from "lit-html";

import {
    type GameRulesDisplay,
    type PlayPanel,
    type WallHashDisplay,
} from "@/entities/client/model/play-display";
import { type PlayCommand, type WallHashCopyOutcome } from "@/entities/client/model/play-ui";
import { PANEL_CONTROL_FOCUS_KEY } from "@/entities/table";
import { wallCheckUrl } from "@/shared/config";
import { type MessageKey, t, tParts } from "@/shared/i18n";
import { focusOnFirstRender, keepTabInside } from "@/shared/ui";

const CLOSE: PlayCommand = { kind: "close_game_info" };

const COPY_NOTICES: Readonly<Record<WallHashCopyOutcome, MessageKey>> = {
    copied: "game.wall_hash.copied",
    failed: "game.wall_hash.copy_failed",
};

type GameInfoDisplay = Extract<PlayPanel, { readonly kind: "game_info" }>;

function RuleRow(name: MessageKey, value: string): TemplateResult {
    return html`<dt>${t(name)}</dt><dd>${value}</dd>`;
}

function RulesSection({ gameLength, hints, timer }: GameRulesDisplay): TemplateResult {
    return html`<section class="game-info__section">
        <h3 class="game-info__heading">${t("game.info.rules")}</h3>
        <dl class="game-info__rules">
            ${RuleRow("game.info.ruleset", t("game.info.ruleset_standard"))}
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
        </dl>
    </section>`;
}

function WallCheckLink(): TemplateResult {
    return html`<a href=${wallCheckUrl()} target="_blank" rel="noopener">${t("game.wall_hash.check_link")}</a>`;
}

function WallHashSection(
    { copy, hash }: WallHashDisplay,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    return html`<section class="game-info__section">
        <div class="game-info__hash-head">
            <h3 class="game-info__heading">${t("game.wall_hash.title")}</h3>
            <p class="game-info__hash-status" role="status">${copy === null ? nothing : t(COPY_NOTICES[copy])}</p>
        </div>
        <p class="game-info__hash-detail">${tParts("game.wall_hash.detail", { check: WallCheckLink() })}</p>
        <div class="game-info__hash-row">
            <p class="game-info__hash-value">${hash}</p>
            <button type="button" class="secondary game-info__copy" @click=${() => onCommand({ hash, kind: "copy_wall_hash" })}>
                ${t("game.wall_hash.copy")}
            </button>
        </div>
    </section>`;
}

export function GameInfo(
    { rules, wallHash }: GameInfoDisplay,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    function onKeydown(event: KeyboardEvent): void {
        if (event.key === "Tab") {
            keepTabInside(event);
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            onCommand(CLOSE);
        }
    }
    return html`<div
        class="game-info"
        role="dialog"
        aria-modal="true"
        aria-label=${t("game.info.title")}
        tabindex="-1"
        ${focusOnFirstRender()}
        @keydown=${onKeydown}
    >
        <header class="game-info__head">
            <p class="game-info__title">${t("game.info.title")}</p>
            <button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="game-info__close" aria-label=${t("common.close")} @click=${() => onCommand(CLOSE)}>
                ${CloseIcon()}
            </button>
        </header>
        ${RulesSection(rules)}
        ${wallHash === null ? nothing : WallHashSection(wallHash, onCommand)}
    </div>`;
}
