import { type TemplateResult, html, nothing } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { pageCompassDora, pageKitaByPlate, pageUnevenTiles } from "./board-appearance";
import {
    BOARD_COLOUR_PRESETS,
    BOARD_COLOUR_SETTINGS,
    type BoardColourPresetName,
    type BoardColourSetting,
    type SetBoardAppearance,
    pageBoardColour,
    previewBoardColour,
} from "./board-colours";
import {
    CompassDoraPicture,
    KitaByPlatePicture,
    TablePatternPicture,
    TileLabelsPicture,
    UnevenTilesPicture,
} from "./board-pictures";
import { pageLocale } from "./locale";
import { ChoiceRow, SettingsGroup, SwitchRow } from "./settings-rows";
import { t } from "./shared-i18n";
import {
    type TableImageError,
    cancelTableImageLoads,
    pageTableImage,
    preloadTableImage,
} from "./table-image";
import {
    DEFAULT_TABLE_PATTERN,
    TABLE_PATTERNS,
    type TablePattern,
    pageTablePattern,
} from "./table-pattern";
import { pageTileLabels } from "./tile-labels";
import { followTileSet } from "./tile-set-following";
import { TILE_SET_PREVIEWS } from "./tile-set-previews";
import { DEFAULT_TILE_SET, TILE_SETS, type TileSet } from "./tile-sets";
import {
    WIND_LETTERS,
    WIND_SCRIPT_LANGS,
    type WindScript,
    pageWindScript,
    windScriptsOf,
} from "./winds";

type MessageKey = Parameters<typeof t>[0];

export interface BoardSettingsProps {
    readonly onBoardAppearance: SetBoardAppearance;
    readonly onWinds: (script: WindScript) => void;
}

const WIND_SCRIPT_NAMES: Readonly<Record<WindScript, MessageKey>> = {
    cyrillic: "settings.winds.cyrillic",
    kanji: "settings.winds.kanji",
    latin: "settings.winds.latin",
};

function TileLabelsRow(onChange: SetBoardAppearance): TemplateResult {
    const on = pageTileLabels() !== null;
    return SwitchRow(
        {
            name: t("settings.tile_labels"),
            picture: TileLabelsPicture(on, pageWindScript()),
            setting: "tileLabels",
        },
        { on, onToggle: () => onChange({ on: !on, setting: "tileLabels" }) },
    );
}

function CompassDoraRow(onChange: SetBoardAppearance): TemplateResult {
    const on = pageCompassDora();
    return SwitchRow(
        {
            name: t("settings.compass_dora"),
            picture: CompassDoraPicture(on),
            setting: "compassDora",
        },
        { on, onToggle: () => onChange({ on: !on, setting: "compassDora" }) },
    );
}

function KitaByPlateRow(onChange: SetBoardAppearance): TemplateResult {
    const on = pageKitaByPlate();
    return SwitchRow(
        {
            name: t("settings.kita_by_plate"),
            picture: KitaByPlatePicture(on),
            setting: "kitaByPlate",
        },
        { on, onToggle: () => onChange({ on: !on, setting: "kitaByPlate" }) },
    );
}

function UnevenTilesRow(onChange: SetBoardAppearance): TemplateResult {
    const on = pageUnevenTiles();
    return SwitchRow(
        {
            name: t("settings.uneven_tiles"),
            picture: UnevenTilesPicture(on),
            setting: "unevenTiles",
        },
        { on, onToggle: () => onChange({ on: !on, setting: "unevenTiles" }) },
    );
}

function WindsRow(onWinds: (script: WindScript) => void): TemplateResult {
    const current = pageWindScript();
    return ChoiceRow({
        choices: windScriptsOf(pageLocale()).map(
            (script) => html`<button
                type="button"
                class="secondary settings__option"
                lang=${WIND_SCRIPT_LANGS[script]}
                data-script=${script}
                aria-label=${t(WIND_SCRIPT_NAMES[script])}
                aria-current=${script === current ? "true" : nothing}
                @click=${() => onWinds(script)}
            >${WIND_LETTERS[script].join("")}</button>`,
        ),
        name: t("settings.winds"),
        setting: "winds",
    });
}

const COLOUR_LABELS: Readonly<Record<BoardColourSetting, MessageKey>> = {
    backColour: "settings.back_colour",
    tableColour: "settings.table_colour",
};

const PRESET_NAMES: Readonly<Record<BoardColourPresetName, MessageKey>> = {
    blue: "settings.colour.blue",
    burgundy: "settings.colour.burgundy",
    charcoal: "settings.colour.charcoal",
    default: "settings.colour.default",
    green: "settings.colour.green",
    lavender: "settings.colour.lavender",
    plum: "settings.colour.plum",
    red: "settings.colour.red",
};

const PATTERN_NAMES: Readonly<Record<TablePattern, MessageKey>> = {
    flowers: "settings.pattern.flowers",
    plain: "settings.pattern.plain",
    seats: "settings.pattern.seats",
};

function TablePatternRow(onChange: SetBoardAppearance): TemplateResult {
    const current = pageTablePattern();
    return ChoiceRow({
        choices: TABLE_PATTERNS.map(
            (pattern) => html`<button
                type="button"
                class="secondary settings__option settings__option--picture"
                data-pattern=${pattern}
                aria-pressed=${String(pattern === current)}
                @click=${() => onChange({ setting: "tablePattern", value: pattern })}
            >${TablePatternPicture(pattern)}${t(PATTERN_NAMES[pattern])}</button>`,
        ),
        name: t("settings.table_pattern"),
        setting: "tablePattern",
    });
}

const TILE_SET_NAMES: Readonly<Record<TileSet, MessageKey>> = {
    "fluffy-stuff": "settings.tile_set.fluffy_stuff",
    ronin: "settings.tile_set.ronin",
};

function TileSetRow(onChange: SetBoardAppearance): TemplateResult {
    return ChoiceRow({
        choices: TILE_SETS.map(
            (set) => html`<button
                type="button"
                class="secondary settings__option settings__option--picture"
                data-tile-set=${set}
                aria-pressed=${followTileSet((chosen) => String(chosen === set))}
                @click=${() => onChange({ setting: "tileSet", value: set })}
            ><img class="settings__tiles" src=${TILE_SET_PREVIEWS[set]} alt="" loading="lazy" />${t(
                TILE_SET_NAMES[set],
            )}</button>`,
        ),
        name: t("settings.tile_set"),
        setting: "tileSet",
    });
}

const TABLE_IMAGE_ERRORS: Readonly<Record<TableImageError, MessageKey>> = {
    not_https: "settings.image.not_https",
    not_image: "settings.image.not_image",
};

interface TableImageParts {
    readonly url: HTMLInputElement;
    readonly apply: HTMLButtonElement;
    readonly errors: readonly HTMLElement[];
}

function tableImageParts(from: EventTarget | null): TableImageParts | null {
    const row = from instanceof Element ? from.closest(".board-image") : null;
    const url = row?.querySelector(".board-image__url");
    const apply = row?.querySelector(".board-image__apply");
    const errors = row?.querySelectorAll<HTMLElement>(".board-image__error") ?? [];
    return url instanceof HTMLInputElement && apply instanceof HTMLButtonElement
        ? { apply, errors: [...errors], url }
        : null;
}

function showTableImageLoading(
    parts: TableImageParts,
    loading: boolean,
    shown: TableImageError | null = null,
): void {
    parts.apply.disabled = loading;
    for (const error of parts.errors) {
        error.hidden = error.dataset.error !== shown;
    }
}

async function loadTableImage(event: Event, onChange: SetBoardAppearance): Promise<void> {
    const parts = tableImageParts(event.currentTarget);
    if (parts === null || parts.apply.disabled) {
        return;
    }
    showTableImageLoading(parts, true);
    const outcome = await preloadTableImage(parts.url.value);
    if (outcome.kind !== "superseded") {
        showTableImageLoading(parts, false, outcome.kind === "failed" ? outcome.error : null);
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

function TableImageErrorText(error: TableImageError): TemplateResult {
    return html`<span class="board-image__error" data-error=${error} role="alert" hidden
        >${t(TABLE_IMAGE_ERRORS[error])}</span>`;
}

function TableImageRow(onChange: SetBoardAppearance): TemplateResult {
    const current = pageTableImage();
    function load(event: Event): void {
        void loadTableImage(event, onChange);
    }
    return html`<div
        class="settings__row settings__row--choice board-image ${current === null ? "" : "board-image--set"}"
        data-setting="tableImage"
        role="group"
        aria-label=${t("settings.table_image")}
    >
        <span class="settings__name" aria-hidden="true">${t("settings.table_image")}</span>
        ${current === null ? nothing : TableImagePreview(current)}<span class="board-image__controls"
            ><input
                type="url"
                class="board-image__url"
                inputmode="url"
                autocomplete="off"
                spellcheck="false"
                placeholder=${t("settings.image.placeholder")}
                aria-label=${t("settings.table_image")}
                .value=${current ?? ""}
                @input=${editTableImage}
                @keydown=${(event: KeyboardEvent) => {
                    if (event.key === "Enter" && !event.isComposing) {
                        event.preventDefault();
                        load(event);
                    }
                }}
            /><button
                type="button"
                class="secondary settings__button board-image__apply"
                @click=${load}
            >${t("settings.image.apply")}</button>${
                current === null
                    ? nothing
                    : html`<button
                          type="button"
                          class="secondary settings__button board-image__remove"
                          @click=${(event: Event) => removeTableImage(event, onChange)}
                      >${t("settings.image.remove")}</button>`
            }</span>
        ${TableImageErrorText("not_https")}${TableImageErrorText("not_image")}
        <span class="settings__hint">${t("settings.image.hint")}</span>
    </div>`;
}

function showTableImageBroken(event: Event): void {
    const parts = tableImageParts(event.currentTarget);
    if (parts !== null) {
        showTableImageLoading(parts, false, "not_image");
    }
}

function TableImagePreview(href: string): TemplateResult {
    return html`<span class="board-image__table"
        ><img
            class="board-image__preview"
            referrerpolicy="no-referrer"
            src=${href}
            alt=""
            @error=${showTableImageBroken}
    /></span>`;
}

function valueOfInput(event: Event): string | null {
    return event.target instanceof HTMLInputElement ? event.target.value : null;
}

function BoardColourRow(setting: BoardColourSetting, onColour: SetBoardAppearance): TemplateResult {
    const current = pageBoardColour(setting);
    const presets = BOARD_COLOUR_PRESETS[setting];
    const custom = !presets.some((preset) => preset.value === current);
    const coveredByImage = setting === "tableColour" && pageTableImage() !== null;
    return ChoiceRow({
        choices: html`${presets.map(
            (preset) => html`<button
                type="button"
                class="secondary settings__swatch"
                style=${styleMap({ "--swatch": preset.value })}
                aria-label=${t(PRESET_NAMES[preset.name])}
                aria-pressed=${String(preset.value === current)}
                ?disabled=${coveredByImage}
                @click=${() => onColour({ setting, value: preset.value })}
            ></button>`,
        )}<label
                class="settings__swatch settings__swatch--custom"
                data-custom=${String(custom)}
                style=${styleMap({ "--swatch": current })}
                title=${t("settings.colour.custom")}
                ><input
                    type="color"
                    aria-label=${t("settings.colour.custom")}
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
            /></label>`,
        disabled: coveredByImage,
        name: t(COLOUR_LABELS[setting]),
        setting,
    });
}

function dropTableImageDraft(button: EventTarget | null): void {
    cancelTableImageLoads();
    const field =
        button instanceof Element
            ? button.closest(".settings")?.querySelector(".board-image__url")
            : null;
    const parts = tableImageParts(field ?? null);
    if (parts !== null) {
        showTableImageLoading(parts, false);
        parts.url.value = "";
    }
}

function resetBoardSettings(event: Event, props: BoardSettingsProps): void {
    dropTableImageDraft(event.currentTarget);
    const { onBoardAppearance } = props;
    onBoardAppearance({ on: false, setting: "tileLabels" });
    onBoardAppearance({ on: true, setting: "compassDora" });
    onBoardAppearance({ on: true, setting: "kitaByPlate" });
    onBoardAppearance({ on: false, setting: "unevenTiles" });
    for (const setting of BOARD_COLOUR_SETTINGS) {
        onBoardAppearance({ setting, value: BOARD_COLOUR_PRESETS[setting][0].value });
    }
    onBoardAppearance({ setting: "tileSet", value: DEFAULT_TILE_SET });
    onBoardAppearance({ setting: "tablePattern", value: DEFAULT_TABLE_PATTERN });
    onBoardAppearance({ setting: "tableImage", value: null });
    props.onWinds(windScriptsOf(pageLocale())[0]);
}

function ResetBoardRow(props: BoardSettingsProps): TemplateResult {
    return html`<button
        type="button"
        class="secondary settings__row settings__reset"
        @click=${(event: Event) => resetBoardSettings(event, props)}
    >${t("settings.reset_board")}</button>`;
}

export function BoardSettings(props: BoardSettingsProps): TemplateResult {
    const { onBoardAppearance, onWinds } = props;
    return html`${SettingsGroup([
        TileLabelsRow(onBoardAppearance),
        WindsRow(onWinds),
        CompassDoraRow(onBoardAppearance),
        KitaByPlateRow(onBoardAppearance),
        UnevenTilesRow(onBoardAppearance),
    ])}${SettingsGroup([
        TileSetRow(onBoardAppearance),
        BoardColourRow("backColour", onBoardAppearance),
    ])}${SettingsGroup([
        BoardColourRow("tableColour", onBoardAppearance),
        TablePatternRow(onBoardAppearance),
        TableImageRow(onBoardAppearance),
    ])}${SettingsGroup([ResetBoardRow(props)])}`;
}
