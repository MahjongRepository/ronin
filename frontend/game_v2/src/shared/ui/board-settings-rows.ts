import { BoardAppearanceRows, WindsRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { type MessageKey, type WindScript, t } from "@/shared/i18n";
import {
    BOARD_COLOUR_PRESETS,
    BOARD_COLOUR_SETTINGS,
    type BoardColourPresetName,
    type BoardColourSetting,
    type SetBoardAppearance,
    TABLE_PATTERNS,
    type TablePattern,
    pageBoardColour,
    pageTablePattern,
    previewBoardColour,
} from "@/shared/lib";

export interface BoardSettingsRowsProps {
    readonly onBoardAppearance: SetBoardAppearance;
    readonly onWinds: (script: WindScript) => void;
}

const COLOUR_LABELS: Readonly<Record<BoardColourSetting, MessageKey>> = {
    backColour: "game.settings.back_colour",
    tableColour: "game.settings.table_colour",
};

const PRESET_NAMES: Readonly<Record<BoardColourPresetName, MessageKey>> = {
    blue: "game.settings.colour.blue",
    burgundy: "game.settings.colour.burgundy",
    charcoal: "game.settings.colour.charcoal",
    default: "game.settings.colour.default",
    green: "game.settings.colour.green",
    lavender: "game.settings.colour.lavender",
    plum: "game.settings.colour.plum",
    red: "game.settings.colour.red",
};

const PATTERN_NAMES: Readonly<Record<TablePattern, MessageKey>> = {
    frame: "game.settings.pattern.frame",
    plain: "game.settings.pattern.plain",
    waves: "game.settings.pattern.waves",
};

function TablePatternRow(block: string, onChange: SetBoardAppearance): TemplateResult {
    const current = pageTablePattern();
    return html`<div
        class="${block}__item board-pattern"
        role="group"
        aria-label=${t("game.settings.table_pattern")}
    >
        <span class="${block}__item-name" aria-hidden="true">${t("game.settings.table_pattern")}</span>
        <span class="${block}__languages board-pattern__choices">${TABLE_PATTERNS.map(
            (pattern) => html`<button
                type="button"
                class="secondary ${block}__language-option"
                data-pattern=${pattern}
                aria-pressed=${String(pattern === current)}
                @click=${() => onChange({ setting: "tablePattern", value: pattern })}
            >${t(PATTERN_NAMES[pattern])}</button>`,
        )}</span>
    </div>`;
}

function valueOfInput(event: Event): string | null {
    return event.target instanceof HTMLInputElement ? event.target.value : null;
}

function BoardColourRow(
    block: string,
    setting: BoardColourSetting,
    onColour: SetBoardAppearance,
): TemplateResult {
    const current = pageBoardColour(setting);
    const presets = BOARD_COLOUR_PRESETS[setting];
    const custom = !presets.some((preset) => preset.value === current);
    return html`<div
        class="${block}__item board-colour"
        data-setting=${setting}
        role="group"
        aria-label=${t(COLOUR_LABELS[setting])}
    >
        <span class="${block}__item-name" aria-hidden="true">${t(COLOUR_LABELS[setting])}</span>
        <span class="board-colour__choices">${presets.map(
            (preset) => html`<button
                type="button"
                class="board-colour__swatch"
                style=${styleMap({ "--swatch": preset.value })}
                aria-label=${t(PRESET_NAMES[preset.name])}
                aria-pressed=${String(preset.value === current)}
                @click=${() => onColour({ setting, value: preset.value })}
            ></button>`,
        )}<label
                class="board-colour__custom"
                data-custom=${String(custom)}
                style=${styleMap({ "--swatch": current })}
                title=${t("game.settings.colour.custom")}
                ><input
                    type="color"
                    aria-label=${t("game.settings.colour.custom")}
                    .value=${current}
                    @input=${(event: Event) => {
                        const value = valueOfInput(event);
                        if (value !== null) {
                            previewBoardColour(setting, value);
                        }
                    }}
                    @change=${(event: Event) => {
                        const value = valueOfInput(event);
                        if (value !== null) {
                            onColour({ setting, value });
                        }
                    }}
            /></label></span>
    </div>`;
}

export function BoardColourRows(block: string, onColour: SetBoardAppearance): TemplateResult {
    return html`${BOARD_COLOUR_SETTINGS.map((setting) => BoardColourRow(block, setting, onColour))}`;
}

export function BoardSettingsRows(block: string, props: BoardSettingsRowsProps): TemplateResult {
    const { onBoardAppearance } = props;
    return html`${BoardAppearanceRows(block, (setting, on) => onBoardAppearance({ on, setting }))}${WindsRow(
        block,
        props.onWinds,
    )}${BoardColourRows(block, onBoardAppearance)}${TablePatternRow(block, onBoardAppearance)}`;
}
