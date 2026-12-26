import { ChoiceRow, SettingsGroup, SwitchRow, ValueRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";

import { GAME_LENGTHS, type GameMode } from "@/game-modes";
import { t } from "@/i18n";
import {
    RULE_SWITCHES,
    STARTING_SCORES,
    STARTING_SCORE_HINTS,
    UMAS,
    UMA_POINTS,
} from "@/table-rules";
import {
    LIVE_DELAYS,
    STANDARD_TABLE,
    TABLE_TIMERS,
    TOURNAMENT_TABLE,
    type TableSettings,
    hintsLabel,
    isSameTable,
    lengthLabel,
    liveDelayLabel,
    startingScoreLabel,
    switchLabel,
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

function startingScoreHint(table: TableSettings | null): TemplateResult {
    return hintVariantsTemplate(
        STARTING_SCORES.map((score) => ({
            shown: score === table?.starting_score,
            text: t(STARTING_SCORE_HINTS[score]),
        })),
    );
}

function umaHint(table: TableSettings | null): TemplateResult {
    return hintVariantsTemplate(
        UMAS.map((uma) => ({
            shown: uma === table?.uma,
            text: t("table_rules.uma_hint", UMA_POINTS[uma]),
        })),
    );
}

function ruleValuesTemplate(table: TableSettings | null): TemplateResult | typeof nothing {
    return SettingsGroup(
        [
            ValueRow({
                hint: startingScoreHint(table),
                name: t("table_rules.starting_score"),
                setting: "startingScore",
                value: table === null ? UNKNOWN_VALUE : startingScoreLabel(table.starting_score),
            }),
            ValueRow({
                hint: umaHint(table),
                name: t("table_rules.uma"),
                setting: "uma",
                value: table?.uma ?? UNKNOWN_VALUE,
            }),
            ...RULE_SWITCHES.map(({ hint, name, rule }) =>
                ValueRow({
                    hint: t(hint),
                    name: t(name),
                    setting: rule,
                    value: table === null ? UNKNOWN_VALUE : switchLabel(table[rule]),
                }),
            ),
        ],
        t("table_rules.title"),
    );
}

function tableSettingsTemplate(table: TableSettings | null, mode: GameMode): TemplateResult {
    return html`
        <div class="settings table-settings">
            ${SettingsGroup([
                ValueRow({
                    hint: t("table_settings.length_hint"),
                    name: t("table_settings.length"),
                    setting: "length",
                    value: table === null ? UNKNOWN_VALUE : lengthLabel(table.length),
                }),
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
            ${mode.takesRules ? ruleValuesTemplate(table) : nothing}
        </div>
    `;
}

interface PresetSaving {
    readonly justSaved: boolean;
    readonly save: () => void;
    readonly saveFailed: boolean;
}

interface TablePresets {
    readonly saved: TableSettings | null;
    readonly saving: PresetSaving | null;
}

interface TableEditing {
    readonly change: (change: Partial<TableSettings>) => void;
    readonly enabled: boolean;
    readonly mode: GameMode;
    readonly presets: TablePresets;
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
    saved: TableSettings | null,
    { justSaved, save, saveFailed }: PresetSaving,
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
        ${
            saveFailed
                ? html`<p class="table-presets-failure" role="alert">${t("table_settings.presets.save_failed")}</p>`
                : nothing
        }
    `;
}

function presetsTemplate(table: TableSettings, editing: TableEditing): TemplateResult {
    const { saved, saving } = editing.presets;
    const presets = [{ label: t("table_settings.presets.standard"), set: STANDARD_TABLE }];
    if (editing.mode.takesRules) {
        presets.push({ label: t("table_settings.presets.tournament"), set: TOURNAMENT_TABLE });
    }
    if (saved !== null) {
        presets.push({ label: t("table_settings.presets.mine"), set: saved });
    }
    const name = t("table_settings.presets");
    const single = presets.length === 1 ? "table-presets--single" : "";
    const pickOnly = saving === null ? "table-presets--pick-only" : "";
    return html`
        <div class="settings__row table-presets ${single} ${pickOnly}" data-setting="presets" role="group" aria-label=${name}>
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
            ${saving === null ? nothing : savePresetTemplate(table, saved, saving)}
        </div>
    `;
}

function ruleControlsTemplate(
    table: TableSettings,
    editing: TableEditing,
): TemplateResult | typeof nothing {
    const disabled = !editing.enabled;
    return SettingsGroup(
        [
            ChoiceRow({
                choices: STARTING_SCORES.map((score) =>
                    optionTemplate(editing, {
                        change: { starting_score: score },
                        label: startingScoreLabel(score),
                        selected: score === table.starting_score,
                    }),
                ),
                disabled,
                hint: startingScoreHint(table),
                name: t("table_rules.starting_score"),
                setting: "startingScore",
            }),
            ChoiceRow({
                choices: UMAS.map((uma) =>
                    optionTemplate(editing, {
                        change: { uma },
                        label: uma,
                        selected: uma === table.uma,
                    }),
                ),
                disabled,
                hint: umaHint(table),
                name: t("table_rules.uma"),
                setting: "uma",
            }),
            ...RULE_SWITCHES.map(({ hint, name, rule }) =>
                SwitchRow(
                    { hint: t(hint), name: t(name), setting: rule },
                    {
                        disabled,
                        on: table[rule],
                        onToggle: () => editing.change({ [rule]: !table[rule] }),
                    },
                ),
            ),
        ],
        t("table_rules.title"),
    );
}

function tableControlsTemplate(table: TableSettings, editing: TableEditing): TemplateResult {
    const disabled = !editing.enabled;
    const presets = presetsTemplate(table, editing);
    const canSavePreset = editing.presets.saving !== null;
    return html`
        <div class="settings table-settings">
            ${canSavePreset ? SettingsGroup([presets]) : nothing}
            ${SettingsGroup([
                canSavePreset ? nothing : presets,
                ChoiceRow({
                    choices: GAME_LENGTHS.map((length) =>
                        optionTemplate(editing, {
                            change: { length },
                            label: lengthLabel(length),
                            selected: length === table.length,
                        }),
                    ),
                    disabled,
                    hint: t("table_settings.length_hint"),
                    name: t("table_settings.length"),
                    setting: "length",
                }),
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
            ${editing.mode.takesRules ? ruleControlsTemplate(table, editing) : nothing}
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
