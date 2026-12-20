import { ChoiceRow, SettingsGroup, SwitchRow, ValueRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";

import { t } from "@/i18n";
import {
    LIVE_DELAYS,
    TABLE_TIMERS,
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

function liveDelayHint(table: TableSettings | null): TemplateResult {
    return html`${t("table_settings.live_delay_hint")} ${liveWarningTemplate(table)}`;
}

function tableSettingsTemplate(table: TableSettings | null): TemplateResult {
    return html`
        <div class="settings table-settings">
            ${SettingsGroup([
                ValueRow({
                    hint: t("table_settings.timer_hint"),
                    name: t("table_settings.timer"),
                    setting: "timer",
                    value: table === null ? UNKNOWN_VALUE : timerLabel(table.timer),
                }),
                ValueRow({
                    hint: liveDelayHint(table),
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

interface TableEditing {
    readonly change: (change: Partial<TableSettings>) => void;
    readonly enabled: boolean;
}

interface TableOption {
    readonly change: Partial<TableSettings>;
    readonly label: string;
    readonly selected: boolean;
}

function optionTemplate({ change, enabled }: TableEditing, option: TableOption): TemplateResult {
    return html`
        <button type="button" class="secondary settings__option"
                aria-pressed=${option.selected ? "true" : "false"}
                ?disabled=${!enabled}
                @click=${() => change(option.change)}>${option.label}</button>
    `;
}

function tableControlsTemplate(table: TableSettings, editing: TableEditing): TemplateResult {
    const disabled = !editing.enabled;
    return html`
        <div class="settings table-settings">
            ${SettingsGroup([
                ChoiceRow({
                    choices: TABLE_TIMERS.map((timer) =>
                        optionTemplate(editing, {
                            change: { timer },
                            label: timer,
                            selected: timer === table.timer,
                        }),
                    ),
                    disabled,
                    hint: t("table_settings.timer_hint"),
                    name: t("table_settings.timer"),
                    setting: "timer",
                }),
                ChoiceRow({
                    choices: LIVE_DELAYS.map((minutes) =>
                        optionTemplate(editing, {
                            change: { live_delay_minutes: minutes },
                            label: liveDelayLabel(minutes),
                            selected: minutes === table.live_delay_minutes,
                        }),
                    ),
                    disabled,
                    hint: liveDelayHint(table),
                    name: t("table_settings.live_delay"),
                    setting: "liveDelay",
                }),
                SwitchRow(
                    {
                        hint: t("table_settings.hints_hint"),
                        name: t("table_settings.hints"),
                        setting: "hints",
                    },
                    {
                        disabled,
                        on: table.hints,
                        onToggle: () => editing.change({ hints: !table.hints }),
                    },
                ),
            ])}
        </div>
    `;
}

interface SummaryLink {
    readonly editable: boolean;
    readonly open: () => void;
}

function tableSummaryTemplate(
    table: TableSettings | null,
    { editable, open }: SummaryLink,
): TemplateResult {
    return html`
        <div class="room-table-summary">
            ${
                table === null
                    ? nothing
                    : html`
                          <button type="button" class="room-table-summary-btn"
                                  title=${t("table_settings.title")}
                                  @click=${open}>
                              ${tableSummaryParts(table).map(
                                  (part) =>
                                      html`<span class="room-table-summary-part">${part}</span>`,
                              )}
                              ${
                                  editable
                                      ? html`<span class="room-table-summary-part room-table-summary-change">${t("table_settings.change")}</span>`
                                      : nothing
                              }
                          </button>
                      `
            }
        </div>
        ${liveWarningTemplate(table)}
    `;
}

export { tableControlsTemplate, tableSettingsTemplate, tableSummaryTemplate };
