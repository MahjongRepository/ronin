import { BoardAppearanceRows, WindsRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import fluffyStuffPreviewUrl from "@/assets/tiles/previews/fluffy-stuff.svg?url";
import roninPreviewUrl from "@/assets/tiles/previews/ronin.svg?url";
import { type MessageKey, type WindScript, pageLocale, t, windScriptsOf } from "@/shared/i18n";
import {
    BOARD_COLOUR_PRESETS,
    BOARD_COLOUR_SETTINGS,
    type BoardColourPresetName,
    type BoardColourSetting,
    DEFAULT_TABLE_PATTERN,
    DEFAULT_TILE_SET,
    type SetBoardAppearance,
    TABLE_PATTERNS,
    TILE_SETS,
    type TablePattern,
    type TileSet,
    cancelTableImageLoads,
    pageBoardColour,
    pageTableImage,
    pageTablePattern,
    preloadTableImage,
    previewBoardColour,
} from "@/shared/lib";

import { tileSetPressed } from "./tile-set-pressed";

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
    flowers: "game.settings.pattern.flowers",
    plain: "game.settings.pattern.plain",
    seats: "game.settings.pattern.seats",
};

function TablePatternRow(block: string, onChange: SetBoardAppearance): TemplateResult {
    const current = pageTablePattern();
    return html`<div
        class="${block}__item ${block}__language board-pattern"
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

const TILE_SET_NAMES: Readonly<Record<TileSet, MessageKey>> = {
    "fluffy-stuff": "game.settings.tile_set.fluffy_stuff",
    ronin: "game.settings.tile_set.ronin",
};

const TILE_SET_PREVIEWS: Readonly<Record<TileSet, string>> = {
    "fluffy-stuff": fluffyStuffPreviewUrl,
    ronin: roninPreviewUrl,
};

function TileSetRow(block: string, onChange: SetBoardAppearance): TemplateResult {
    return html`<div
        class="${block}__item ${block}__language board-tile-set"
        role="group"
        aria-label=${t("game.settings.tile_set")}
    >
        <span class="${block}__item-name" aria-hidden="true">${t("game.settings.tile_set")}</span>
        <span class="board-tile-set__choices">${TILE_SETS.map(
            (set) => html`<button
                type="button"
                class="secondary ${block}__language-option board-tile-set__option"
                data-tile-set=${set}
                aria-pressed=${tileSetPressed(set)}
                @click=${() => onChange({ setting: "tileSet", value: set })}
            ><img class="board-tile-set__preview" src=${TILE_SET_PREVIEWS[set]} alt="" loading="lazy" />${t(
                TILE_SET_NAMES[set],
            )}</button>`,
        )}</span>
    </div>`;
}

interface TableImageParts {
    readonly url: HTMLInputElement;
    readonly apply: HTMLButtonElement;
    readonly error: HTMLElement;
}

function tableImageParts(from: EventTarget | null): TableImageParts | null {
    const row = from instanceof Element ? from.closest(".board-image") : null;
    const url = row?.querySelector(".board-image__url");
    const apply = row?.querySelector(".board-image__apply");
    const error = row?.querySelector(".board-image__error");
    return url instanceof HTMLInputElement &&
        apply instanceof HTMLButtonElement &&
        error instanceof HTMLElement
        ? { apply, error, url }
        : null;
}

function showTableImageLoading(parts: TableImageParts, loading: boolean, failed = false): void {
    parts.apply.disabled = loading;
    parts.error.hidden = !failed;
}

async function loadTableImage(event: Event, onChange: SetBoardAppearance): Promise<void> {
    const parts = tableImageParts(event.currentTarget);
    if (parts === null || parts.apply.disabled) {
        return;
    }
    showTableImageLoading(parts, true);
    const outcome = await preloadTableImage(parts.url.value);
    if (outcome.kind !== "superseded") {
        showTableImageLoading(parts, false, outcome.kind === "failed");
    }
    if (outcome.kind === "loaded") {
        onChange({ setting: "tableImage", value: outcome.href });
    }
}

function editTableImage(event: Event): void {
    const parts = tableImageParts(event.currentTarget);
    cancelTableImageLoads();
    if (parts !== null) {
        showTableImageLoading(parts, false);
    }
}

function removeTableImage(event: Event, onChange: SetBoardAppearance): void {
    const parts = tableImageParts(event.currentTarget);
    if (parts !== null) {
        showTableImageLoading(parts, false);
        parts.url.value = "";
    }
    onChange({ setting: "tableImage", value: null });
}

function TableImageRow(block: string, onChange: SetBoardAppearance): TemplateResult {
    const current = pageTableImage();
    return html`<div
        class="${block}__item ${block}__language board-image"
        role="group"
        aria-label=${t("game.settings.table_image")}
    >
        <span class="${block}__item-name" aria-hidden="true">${t("game.settings.table_image")}</span>
        <span class="board-image__controls"><input
                type="url"
                class="board-image__url"
                inputmode="url"
                autocomplete="off"
                spellcheck="false"
                placeholder=${t("game.settings.image.placeholder")}
                aria-label=${t("game.settings.table_image")}
                .value=${current ?? ""}
                @input=${editTableImage}
                @keydown=${(event: KeyboardEvent) => {
                    if (event.key === "Enter" && !event.isComposing) {
                        event.preventDefault();
                        void loadTableImage(event, onChange);
                    }
                }}
            /><button
                type="button"
                class="secondary board-image__button board-image__apply"
                @click=${(event: Event) => void loadTableImage(event, onChange)}
            >${t("game.settings.image.apply")}</button>${
                current === null
                    ? nothing
                    : html`<button
                          type="button"
                          class="secondary board-image__button board-image__remove"
                          @click=${(event: Event) => removeTableImage(event, onChange)}
                      >${t("game.settings.image.remove")}</button>`
            }</span>
        <span class="board-image__error" role="alert" hidden>${t("game.settings.image.error")}</span>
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
    const coveredByImage = setting === "tableColour" && pageTableImage() !== null;
    return html`<div
        class="${block}__item ${block}__language board-colour"
        data-setting=${setting}
        data-covered=${String(coveredByImage)}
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
                ?disabled=${coveredByImage}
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
                    ?disabled=${coveredByImage}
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

function dropTableImageDraft(button: EventTarget | null): void {
    cancelTableImageLoads();
    const field =
        button instanceof HTMLElement
            ? button.parentElement?.querySelector(".board-image__url")
            : null;
    const parts = tableImageParts(field ?? null);
    if (parts !== null) {
        showTableImageLoading(parts, false);
        parts.url.value = "";
    }
}

function resetBoardSettings(event: Event, props: BoardSettingsRowsProps): void {
    dropTableImageDraft(event.currentTarget);
    const { onBoardAppearance } = props;
    onBoardAppearance({ on: false, setting: "tileLabels" });
    onBoardAppearance({ on: true, setting: "compassDora" });
    for (const setting of BOARD_COLOUR_SETTINGS) {
        onBoardAppearance({ setting, value: BOARD_COLOUR_PRESETS[setting][0].value });
    }
    onBoardAppearance({ setting: "tileSet", value: DEFAULT_TILE_SET });
    onBoardAppearance({ setting: "tablePattern", value: DEFAULT_TABLE_PATTERN });
    onBoardAppearance({ setting: "tableImage", value: null });
    props.onWinds(windScriptsOf(pageLocale())[0]);
}

function ResetBoardRow(props: BoardSettingsRowsProps): TemplateResult {
    return html`<button
        type="button"
        class="secondary board-reset"
        @click=${(event: Event) => resetBoardSettings(event, props)}
    >${t("game.settings.reset_board")}</button>`;
}

export function BoardSettingsRows(block: string, props: BoardSettingsRowsProps): TemplateResult {
    const { onBoardAppearance } = props;
    return html`${BoardAppearanceRows(block, (setting, on) => onBoardAppearance({ on, setting }))}${WindsRow(
        block,
        props.onWinds,
    )}${TileSetRow(block, onBoardAppearance)}${BoardColourRows(block, onBoardAppearance)}${TablePatternRow(block, onBoardAppearance)}${TableImageRow(
        block,
        onBoardAppearance,
    )}${ResetBoardRow(props)}`;
}
