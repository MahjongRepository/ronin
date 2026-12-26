import { ChoiceRow, SettingsGroup, SwitchRow, ValueRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";

import { type GameMode } from "@/game-modes";
import { t } from "@/i18n";
import {
    LIVE_DELAYS,
    STANDARD_TABLE,
    TABLE_TIMERS,
    type TableSettings,
    hintsLabel,
    isSameTable,
    liveDelayLabel,
    tableSummaryParts,
    timerLabel,
} from "@/table-settings";

const UNKNOWN_VALUE = "\u00a0";

function liveWarningText(table: TableSettings | null): string | null {
    return table?.live_delay_minutes === 0 ? t("table_settings.live_delay_warning") : null;
}

interface HintVariant {
    readonly shown: boolean;
    readonly text: string;
    readonly warning?: boolean;
}

function hintVariantsTemplate(variants: readonly HintVariant[]): TemplateResult {
    return html`<span class="table-hint-variants">${variants.map(
        ({ shown, text, warning }) =>
            html`<span class="${warning === true ? "room-live-warning" : ""} ${shown ? "" : "inactive"}">${text}</span>`,
    )}</span>`;
}

function liveDelayHint(table: TableSettings | null): TemplateResult {
    const minutes = table?.live_delay_minutes ?? null;
    return hintVariantsTemplate([
        {
            shown: minutes !== null && minutes > 0,
            text: t("table_settings.live_delay_hint", {
                count:
                    minutes === null || minutes === 0 ? STANDARD_TABLE.live_delay_minutes : minutes,
            }),
        },
        { shown: minutes === 0, text: t("table_settings.live_delay_warning"), warning: true },
    ]);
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

interface PresetSaving {
    readonly justSaved: boolean;
    readonly save: () => void;
    readonly saveFailed: boolean;
    readonly saved: TableSettings | null;
}

interface TableEditing {
    readonly change: (change: Partial<TableSettings>) => void;
    readonly enabled: boolean;
    readonly presets: PresetSaving | null;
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

function savePresetTemplate(
    table: TableSettings,
    { justSaved, save, saved }: PresetSaving,
): TemplateResult {
    const [label, done] = isSameTable(table, STANDARD_TABLE)
        ? [t("table_settings.presets.delete"), t("table_settings.presets.deleted")]
        : [t("table_settings.presets.save"), t("table_settings.presets.saved")];
    const unsaved = !isSameTable(table, saved ?? STANDARD_TABLE);
    const confirmation = justSaved && !unsaved ? done : null;
    return html`
        ${
            unsaved || confirmation !== null
                ? html`
                      <button type="button" class="secondary table-presets-save"
                              aria-disabled=${unsaved ? "false" : "true"}
                              data-saved=${unsaved ? "false" : "true"}
                              @click=${unsaved ? save : nothing}>${confirmation ?? label}</button>
                  `
                : nothing
        }
        <span class="lobby-visually-hidden" role="status">${confirmation ?? nothing}</span>
    `;
}

function presetsTemplate(
    table: TableSettings,
    editing: TableEditing,
    saving: PresetSaving,
): TemplateResult {
    const presets = [{ label: t("table_settings.presets.standard"), set: STANDARD_TABLE }];
    if (saving.saved !== null) {
        presets.push({ label: t("table_settings.presets.mine"), set: saving.saved });
    }
    const name = t("table_settings.presets");
    return html`
        <div class="settings__row table-presets ${saving.saved === null ? "table-presets--single" : ""}" data-setting="presets" role="group" aria-label=${name}>
            <span class="settings__name" aria-hidden="true">${name}</span>
            <span class="settings__choices">
                ${presets.map(({ label, set }) =>
                    optionTemplate(editing, {
                        change: set,
                        label,
                        selected: isSameTable(table, set),
                    }),
                )}
            </span>
            ${savePresetTemplate(table, saving)}
            ${
                saving.saveFailed
                    ? html`<p class="table-presets-failure" role="alert">${t("table_settings.presets.save_failed")}</p>`
                    : nothing
            }
        </div>
    `;
}

function tableControlsTemplate(table: TableSettings, editing: TableEditing): TemplateResult {
    const disabled = !editing.enabled;
    return html`
        <div class="settings table-settings">
            ${
                editing.presets === null
                    ? nothing
                    : SettingsGroup([presetsTemplate(table, editing, editing.presets)])
            }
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

function summaryLineTemplate(
    table: TableSettings,
    mode: GameMode,
    link: SummaryLink | null,
): TemplateResult {
    const warning = liveWarningText(table);
    const parts = html`
        ${tableSummaryParts(table, mode).map(
            (part) => html`<span class="room-table-summary-part">${part}</span>`,
        )}
        ${
            warning === null
                ? nothing
                : html`<span class="room-table-summary-part room-table-summary-warning"><span class="room-live-warning">${warning}</span></span>`
        }
    `;
    if (link === null) {
        return html`<span class="room-table-summary-line">${parts}</span>`;
    }
    return html`
        <button type="button" class="room-table-summary-line"
                title=${t("table_settings.title")}
                @click=${link.open}>
            ${parts}
            ${
                link.editable
                    ? html`<span class="room-table-summary-part room-table-summary-change">${t("table_settings.change")}</span>`
                    : nothing
            }
        </button>
    `;
}

function tableSummaryTemplate(
    table: TableSettings | null,
    mode: GameMode,
    link: SummaryLink | null,
): TemplateResult {
    return html`
        <div class="room-table-summary">
            ${table === null ? nothing : summaryLineTemplate(table, mode, link)}
        </div>
        <div class="lobby-visually-hidden" role="status">${liveWarningText(table) ?? nothing}</div>
    `;
}

export { liveWarningText, tableControlsTemplate, tableSettingsTemplate, tableSummaryTemplate };
