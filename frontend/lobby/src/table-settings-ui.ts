import { ChoiceRow, SettingsGroup, SwitchRow, ValueRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";
import { type Ref, createRef, ref } from "lit-html/directives/ref.js";

import { GAME_LENGTHS, type GameMode } from "@/game-modes";
import { t } from "@/i18n";
import {
    COMMON_STARTING_SCORES,
    RULE_SWITCHES,
    type RuleSwitch,
    STANDARD_RULES,
    STARTING_SCORE_LIMITS,
    type TableRules,
    UMAS,
    UMA_POINTS,
    readTypedScore,
    targetScore,
} from "@/table-rules";
import {
    LIVE_DELAYS,
    STANDARD_TABLE,
    TABLE_TIMERS,
    TOURNAMENT_TABLE,
    TURBO,
    type TableSettings,
    type TableTimer,
    hintsLabel,
    isSameTable,
    lengthLabel,
    liveDelayLabel,
    startingScoreLabel,
    switchLabel,
    tableSummaryParts,
    timerLabel,
} from "@/table-settings";
import { turboIcon } from "@/turbo-icon";

const UNKNOWN_VALUE = "\u00a0";
const SCORE_LIMITS_ID = "starting-score-limits";

function liveWarningText(table: TableSettings | null): string | null {
    return table?.live_delay_minutes === 0 ? t("table_settings.live_delay_warning") : null;
}

interface HintVariant {
    readonly error?: { readonly id: string };
    readonly shown: boolean;
    readonly text: string;
    readonly warning?: boolean;
}

function hintVariantsTemplate(variants: readonly HintVariant[]): TemplateResult {
    return html`<span class="table-hint-variants">${variants.map(
        ({ error, shown, text, warning }) =>
            error === undefined
                ? html`<span class="${warning === true ? "room-live-warning" : ""} ${shown ? "" : "inactive"}">${text}</span>`
                : html`<span class="table-hint-error inactive" id=${error.id}>${text}</span>`,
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

function timerHint(table: TableSettings | null): TemplateResult {
    const isTurbo = table?.timer === TURBO;
    return hintVariantsTemplate([
        { shown: table !== null && !isTurbo, text: t("table_settings.timer_hint") },
        { shown: isTurbo, text: t("table_settings.timer_turbo_hint") },
    ]);
}

function timerValue(timer: TableTimer): TemplateResult | string {
    return timer === TURBO ? html`${turboIcon()}${timerLabel(timer)}` : timerLabel(timer);
}

interface TableSeating {
    readonly mode: GameMode;
    readonly takesBots: boolean;
}

function startingScoreHint(rules: TableRules | null, { takesBots }: TableSeating): HintVariant {
    const isVaried = rules !== null && rules.starting_score !== STANDARD_RULES.starting_score;
    return { shown: takesBots && isVaried, text: t("table_rules.starting_score_bots_hint") };
}

function startingScoreControlHints(
    rules: TableRules,
    seating: TableSeating,
): readonly HintVariant[] {
    const warning = startingScoreHint(rules, seating);
    const limits = t("table_rules.starting_score_limits", STARTING_SCORE_LIMITS);
    return [
        { shown: !warning.shown, text: limits },
        ...(seating.takesBots ? [warning] : []),
        { error: { id: SCORE_LIMITS_ID }, shown: false, text: limits },
    ];
}

function tobiHint(rules: TableRules | null, seating: TableSeating): TemplateResult {
    const offHint = seating.takesBots
        ? t("table_rules.tobi_off_bots_hint")
        : t("table_rules.tobi_off_hint");
    return hintVariantsTemplate([
        { shown: rules?.tobi === true, text: t("table_rules.tobi_hint") },
        { shown: rules?.tobi === false, text: offHint },
    ]);
}

function ruleHint(
    rule: RuleSwitch,
    rules: TableRules | null,
    seating: TableSeating,
): TemplateResult | string {
    const points = targetScore((rules ?? STANDARD_RULES).starting_score);
    switch (rule) {
        case "oka": {
            return t("table_rules.oka_hint");
        }
        case "tobi": {
            return tobiHint(rules, seating);
        }
        case "agariyame": {
            return t("table_rules.agariyame_hint", { points });
        }
        case "extra_round": {
            return t("table_rules.extra_round_hint", { points });
        }
        case "split_ties": {
            return t("table_rules.split_ties_hint");
        }
        case "double_yakuman": {
            return t("table_rules.double_yakuman_hint");
        }
        case "triple_ron_draw": {
            return t("table_rules.triple_ron_draw_hint");
        }
    }
}

function umaHint(table: TableSettings | null): TemplateResult {
    return hintVariantsTemplate(
        UMAS.map((uma) => ({
            shown: uma === table?.uma,
            text: t("table_rules.uma_hint", UMA_POINTS[uma]),
        })),
    );
}

function ruleValuesTemplate(
    table: TableSettings | null,
    seating: TableSeating,
): TemplateResult | typeof nothing {
    const scoreHint = startingScoreHint(table, seating);
    return SettingsGroup(
        [
            ValueRow({
                ...(scoreHint.shown ? { hint: scoreHint.text } : {}),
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
            ...RULE_SWITCHES.map(({ name, rule }) =>
                ValueRow({
                    hint: ruleHint(rule, table, seating),
                    name: t(name),
                    setting: rule,
                    value: table === null ? UNKNOWN_VALUE : switchLabel(table[rule]),
                }),
            ),
        ],
        t("table_rules.title"),
    );
}

function tableSettingsTemplate(table: TableSettings | null, seating: TableSeating): TemplateResult {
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
                    hint: timerHint(table),
                    name: t("table_settings.timer"),
                    setting: "timer",
                    value: table === null ? UNKNOWN_VALUE : timerValue(table.timer),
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
            ${seating.mode.takesRules ? ruleValuesTemplate(table, seating) : nothing}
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
    readonly presets: TablePresets;
    readonly seating: TableSeating;
}

interface TableOption {
    readonly change: Partial<TableSettings>;
    readonly label: TemplateResult | string;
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
    mode: GameMode,
): TemplateResult {
    const isTournament = mode.takesRules && isSameTable(table, TOURNAMENT_TABLE);
    const [label, done] = isSameTable(table, STANDARD_TABLE)
        ? [t("table_settings.presets.delete"), t("table_settings.presets.deleted")]
        : [t("table_settings.presets.save"), t("table_settings.presets.saved")];
    const unsaved = !isTournament && !isSameTable(table, saved ?? STANDARD_TABLE);
    const confirmation = justSaved && !unsaved && !isTournament ? done : null;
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
    if (editing.seating.mode.takesRules) {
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
            ${saving === null ? nothing : savePresetTemplate(table, saved, saving, editing.seating.mode)}
        </div>
    `;
}

type ScoreField = Ref<HTMLInputElement>;

function ownScoreText({ starting_score: score }: TableRules): string {
    return COMMON_STARTING_SCORES.includes(score) ? "" : startingScoreLabel(score);
}

function resetScoreField({ value: field }: ScoreField, table: TableSettings): void {
    if (field !== undefined) {
        field.value = ownScoreText(table);
        field.removeAttribute("aria-invalid");
    }
}

function scoreFieldTemplate(
    table: TableSettings,
    { change, enabled }: TableEditing,
    field: ScoreField,
): TemplateResult {
    const own = ownScoreText(table);
    function takeScore(): void {
        const input = field.value;
        if (input === undefined) {
            return;
        }
        const score = readTypedScore(input.value);
        if (score !== null) {
            change({ starting_score: score });
            input.value = ownScoreText({ ...table, starting_score: score });
        } else if (input.value.trim() === "") {
            resetScoreField(field, table);
        } else {
            input.setAttribute("aria-invalid", "true");
        }
    }
    return html`
        <input type="text" inputmode="numeric" autocomplete="off" maxlength="10"
               class="table-score-field ${own === "" ? "" : "table-score-field--used"}"
               aria-label=${t("table_rules.starting_score_own")}
               aria-describedby=${SCORE_LIMITS_ID}
               placeholder=${t("table_rules.starting_score_other")}
               .value=${own}
               ?disabled=${!enabled}
               @change=${takeScore}
               ${ref(field)} />
    `;
}

function ruleControlsTemplate(
    table: TableSettings,
    editing: TableEditing,
    field: ScoreField,
): TemplateResult | typeof nothing {
    const { seating } = editing;
    const disabled = !editing.enabled;
    const commonScores = COMMON_STARTING_SCORES.map((score) =>
        optionTemplate(editing, {
            change: { starting_score: score },
            label: startingScoreLabel(score),
            selected: score === table.starting_score,
        }),
    );
    const scoreHints = startingScoreControlHints(table, seating);
    return SettingsGroup(
        [
            ChoiceRow({
                choices: [...commonScores, scoreFieldTemplate(table, editing, field)],
                disabled,
                hint: hintVariantsTemplate(scoreHints),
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
            ...RULE_SWITCHES.map(({ name, rule }) =>
                SwitchRow(
                    { hint: ruleHint(rule, table, seating), name: t(name), setting: rule },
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

function tableControlsTemplate(table: TableSettings, given: TableEditing): TemplateResult {
    const field: ScoreField = createRef();
    const editing: TableEditing = {
        ...given,
        change: (change) => {
            resetScoreField(field, table);
            given.change(change);
        },
    };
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
                            label: timer === TURBO ? timerValue(timer) : timer,
                            selected: timer === table.timer,
                        }),
                    ),
                    disabled,
                    hint: timerHint(table),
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
            ${editing.seating.mode.takesRules ? ruleControlsTemplate(table, editing, field) : nothing}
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
