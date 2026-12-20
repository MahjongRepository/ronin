import { ChoiceRow, SettingsGroup, SwitchRow, ValueRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";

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
} from "@/room/table-settings";

const UNKNOWN_VALUE = "\u00a0";

function liveWarningText(table: TableSettings | null): string | null {
    return table?.live_delay_minutes === 0 ? t("table_settings.live_delay_warning") : null;
}

function liveDelayHint(table: TableSettings | null): TemplateResult {
    const warning = liveWarningText(table);
    return html`${t("table_settings.live_delay_hint")}
        ${warning === null ? nothing : html`<span class="room-live-warning">${warning}</span>`}`;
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
    readonly justSaved: boolean;
    readonly save: () => void;
    readonly saved: TableSettings | null;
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

interface TablePreset {
    readonly label: string;
    readonly set: TableSettings;
}

function presetTemplate(
    table: TableSettings,
    { change, enabled }: TableEditing,
    { label, set }: TablePreset,
): TemplateResult {
    return html`
        <button type="button" class="secondary table-preset"
                aria-pressed=${isSameTable(table, set) ? "true" : "false"}
                ?disabled=${!enabled}
                @click=${() => change(set)}>${label}</button>
    `;
}

function savePresetTemplate(
    table: TableSettings,
    { justSaved, save, saved }: TableEditing,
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

function presetsHintTextTemplate(text: string, shown: boolean): TemplateResult {
    return html`<span class="table-presets-hint ${shown ? "" : "inactive"}">${text}</span>`;
}

function presetsHintTemplate(saved: TableSettings | null): TemplateResult {
    return html`
        <span class="settings__hint">
            ${presetsHintTextTemplate(t("table_settings.presets.hint_unsaved"), saved === null)}
            ${presetsHintTextTemplate(t("table_settings.presets.hint"), saved !== null)}
        </span>
    `;
}

function presetsTemplate(table: TableSettings, editing: TableEditing): TemplateResult {
    const presets: TablePreset[] = [
        { label: t("table_settings.presets.standard"), set: STANDARD_TABLE },
    ];
    if (editing.saved !== null) {
        presets.push({ label: t("table_settings.presets.mine"), set: editing.saved });
    }
    const name = t("table_settings.presets");
    return html`
        <div class="settings__row table-presets" data-setting="presets" role="group" aria-label=${name}>
            <span class="settings__name" aria-hidden="true">${name}</span>
            <span class="table-presets-sets">
                ${presets.map((preset) => presetTemplate(table, editing, preset))}
            </span>
            ${savePresetTemplate(table, editing)}
            ${presetsHintTemplate(editing.saved)}
        </div>
    `;
}

function tableControlsTemplate(table: TableSettings, editing: TableEditing): TemplateResult {
    const disabled = !editing.enabled;
    return html`
        <div class="settings table-settings">
            ${SettingsGroup([presetsTemplate(table, editing)])}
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

function summaryLineTemplate(table: TableSettings, link: SummaryLink | null): TemplateResult {
    const parts = tableSummaryParts(table).map(
        (part) => html`<span class="room-table-summary-part">${part}</span>`,
    );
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
    link: SummaryLink | null,
): TemplateResult {
    return html`
        <div class="room-table-summary">
            ${table === null ? nothing : summaryLineTemplate(table, link)}
        </div>
        <div class="room-live-warning" role="status">${liveWarningText(table) ?? nothing}</div>
    `;
}

export { liveWarningText, tableControlsTemplate, tableSettingsTemplate, tableSummaryTemplate };
