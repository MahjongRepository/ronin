import { SettingsGroup, ValueRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";

import { t } from "@/i18n";
import {
    type TableSettings,
    hintsLabel,
    liveDelayLabel,
    tableSummaryParts,
    timerLabel,
} from "@/room/table-settings";

const UNKNOWN_VALUE = "\u00a0";

function liveWarningTemplate(table: TableSettings | null): TemplateResult | typeof nothing {
    return table?.live_delay_minutes === 0
        ? html`<span class="room-live-warning">${t("table_settings.live_delay_warning")}</span>`
        : nothing;
}

function tableSettingsTemplate(table: TableSettings | null): TemplateResult {
    return html`
        <div class="settings">
            ${SettingsGroup([
                ValueRow({
                    hint: t("table_settings.timer_hint"),
                    name: t("table_settings.timer"),
                    setting: "timer",
                    value: table === null ? UNKNOWN_VALUE : timerLabel(table.timer),
                }),
                ValueRow({
                    hint: html`${t("table_settings.live_delay_hint")} ${liveWarningTemplate(table)}`,
                    name: t("table_settings.live_delay"),
                    setting: "liveDelay",
                    value:
                        table === null ? UNKNOWN_VALUE : liveDelayLabel(table.live_delay_minutes),
                }),
                ValueRow({
                    hint: t("table_settings.hints_hint"),
                    name: t("table_settings.hints"),
                    setting: "hints",
                    value: table === null ? UNKNOWN_VALUE : hintsLabel(table.hints),
                }),
            ])}
        </div>
    `;
}

function tableSummaryTemplate(table: TableSettings | null, onOpen: () => void): TemplateResult {
    return html`
        <div class="room-table-summary">
            ${
                table === null
                    ? nothing
                    : html`
                          <button type="button" class="room-table-summary-btn"
                                  title=${t("table_settings.title")}
                                  @click=${onOpen}>
                              ${tableSummaryParts(table).map(
                                  (part) =>
                                      html`<span class="room-table-summary-part">${part}</span>`,
                              )}
                          </button>
                      `
            }
            ${liveWarningTemplate(table)}
        </div>
    `;
}

export { tableSettingsTemplate, tableSummaryTemplate };
