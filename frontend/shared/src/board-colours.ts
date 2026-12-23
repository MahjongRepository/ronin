import { backShadesOf } from "./back-shades";
import {
    type BoardAppearanceSetting,
    applyBoardAppearance,
    restoreBoardAppearance,
} from "./board-appearance";
import { type LocalStore, type StorageKey, localStore } from "./local-store";
import { applyTableImage, restoreTableImage } from "./table-image";
import { type TablePattern, applyTablePattern, restoreTablePattern } from "./table-pattern";
import { applyTileSet, restoreTileSet } from "./tile-set";
import { type TileSet } from "./tile-sets";

export const BOARD_COLOUR_SETTINGS = ["tableColour", "backColour"] as const;
export type BoardColourSetting = (typeof BOARD_COLOUR_SETTINGS)[number];
export type BoardAppearanceChange =
    | { readonly setting: BoardAppearanceSetting; readonly on: boolean }
    | { readonly setting: BoardColourSetting; readonly value: string }
    | { readonly setting: "tablePattern"; readonly value: TablePattern }
    | { readonly setting: "tableImage"; readonly value: string | null }
    | { readonly setting: "tileSet"; readonly value: TileSet };
export type SetBoardAppearance = (change: BoardAppearanceChange) => void;

export type BoardColourPresetName =
    | "default"
    | "blue"
    | "burgundy"
    | "charcoal"
    | "plum"
    | "red"
    | "green"
    | "lavender";

export interface BoardColourPreset {
    readonly name: BoardColourPresetName;
    readonly value: string;
}

export const BOARD_COLOUR_PRESETS: Readonly<
    Record<BoardColourSetting, readonly [BoardColourPreset, ...BoardColourPreset[]]>
> = {
    backColour: [
        { name: "default", value: "#dcb547" },
        { name: "red", value: "#ed6060" },
        { name: "blue", value: "#469be0" },
        { name: "green", value: "#65b97a" },
        { name: "lavender", value: "#a69aba" },
    ],
    tableColour: [
        { name: "default", value: "#23513e" },
        { name: "blue", value: "#1f4466" },
        { name: "burgundy", value: "#5a2230" },
        { name: "charcoal", value: "#2e3236" },
        { name: "plum", value: "#513965" },
    ],
};

const WHITE = 255;

const TABLE_PROPERTY = "--ronin-table-fill";
const PATTERN_INK_PROPERTIES = [
    "--ronin-table-pattern-ink",
    "--ronin-table-pattern-ink-strong",
] as const;
const LIGHT_TABLE_ATTRIBUTE = "data-light-table";
const LIGHT_TABLE_LUMA = 0.5;
const PATTERN_INK_ON_LIGHT = "var(--ronin-table-pattern-ink-on-light)";
const BACK_PROPERTY = "--ronin-back";
const BACK_LIGHT_PROPERTY = "--ronin-back-light";
const BACK_SHADE_PROPERTY = "--ronin-back-shade";
const BACK_END_PROPERTY = "--ronin-back-end";
const BACK_RIM_PROPERTY = "--ronin-back-rim";
const BACK_SIDE_PROPERTY = "--ronin-back-side";
const BACK_SIDE_LOW_PROPERTY = "--ronin-back-side-low";
const BACK_PROPERTIES = [
    BACK_PROPERTY,
    BACK_LIGHT_PROPERTY,
    BACK_SHADE_PROPERTY,
    BACK_END_PROPERTY,
    BACK_RIM_PROPERTY,
    BACK_SIDE_PROPERTY,
    BACK_SIDE_LOW_PROPERTY,
] as const;

const HEX_COLOUR = /^#[0-9a-f]{6}$/u;

function normalizeBoardColour(value: string): string | null {
    const lower = value.trim().toLowerCase();
    return HEX_COLOUR.test(lower) ? lower : null;
}

function defaultColour(setting: BoardColourSetting): string {
    return BOARD_COLOUR_PRESETS[setting][0].value;
}

function channelsOf(hex: string): readonly number[] {
    return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

function lumaOf(hex: string): number {
    const [red = 0, green = 0, blue = 0] = channelsOf(hex);
    return (0.299 * red + 0.587 * green + 0.114 * blue) / WHITE;
}

function backProperties(base: string): readonly (readonly [string, string])[] {
    const shades = backShadesOf(base);
    return [
        [BACK_PROPERTY, base],
        [BACK_LIGHT_PROPERTY, shades.light],
        [BACK_SHADE_PROPERTY, shades.shade],
        [BACK_END_PROPERTY, shades.end],
        [BACK_RIM_PROPERTY, shades.rim],
        [BACK_SIDE_PROPERTY, shades.side],
        [BACK_SIDE_LOW_PROPERTY, shades.sideLow],
    ];
}

function colourStore(key: StorageKey): LocalStore<string | null> {
    return localStore<string | null>(
        key,
        (stored) => (typeof stored === "string" ? normalizeBoardColour(stored) : null),
        null,
    );
}

const stores: Readonly<Record<BoardColourSetting, LocalStore<string | null>>> = {
    backColour: colourStore("ronin.v2.back-colour"),
    tableColour: colourStore("ronin.v2.table-colour"),
};

export function pageBoardColour(setting: BoardColourSetting): string {
    const property = setting === "tableColour" ? TABLE_PROPERTY : BACK_PROPERTY;
    const inline = document.documentElement.style.getPropertyValue(property);
    return normalizeBoardColour(inline) ?? defaultColour(setting);
}

function previewTableColour(colour: string, isDefault: boolean): void {
    const { style } = document.documentElement;
    document.documentElement.toggleAttribute(
        LIGHT_TABLE_ATTRIBUTE,
        lumaOf(colour) > LIGHT_TABLE_LUMA,
    );
    if (isDefault) {
        style.removeProperty(TABLE_PROPERTY);
        for (const property of PATTERN_INK_PROPERTIES) {
            style.removeProperty(property);
        }
        return;
    }
    style.setProperty(TABLE_PROPERTY, colour);
    const light = lumaOf(colour) > LIGHT_TABLE_LUMA;
    for (const property of PATTERN_INK_PROPERTIES) {
        if (light) {
            style.setProperty(property, PATTERN_INK_ON_LIGHT);
        } else {
            style.removeProperty(property);
        }
    }
}

function previewBackColour(colour: string, isDefault: boolean): void {
    const { style } = document.documentElement;
    if (isDefault) {
        for (const property of BACK_PROPERTIES) {
            style.removeProperty(property);
        }
        return;
    }
    for (const [property, shade] of backProperties(colour)) {
        style.setProperty(property, shade);
    }
}

export function previewBoardColour(setting: BoardColourSetting, value: string): void {
    const colour = normalizeBoardColour(value);
    if (colour === null) {
        return;
    }
    const isDefault = colour === defaultColour(setting);
    if (setting === "tableColour") {
        previewTableColour(colour, isDefault);
        return;
    }
    previewBackColour(colour, isDefault);
}

export function applyBoardColour(setting: BoardColourSetting, value: string): void {
    const colour = normalizeBoardColour(value);
    if (colour === null) {
        return;
    }
    previewBoardColour(setting, colour);
    stores[setting].save(colour);
}

export function restoreBoardColours(): void {
    for (const setting of BOARD_COLOUR_SETTINGS) {
        const stored = stores[setting].load();
        if (stored !== null) {
            previewBoardColour(setting, stored);
        }
    }
}

type BoardValueChange = Exclude<BoardAppearanceChange, { readonly on: boolean }>;
type BoardColourChange = Extract<BoardValueChange, { readonly setting: BoardColourSetting }>;
type BoardChoiceChange = Exclude<BoardValueChange, BoardColourChange>;

function isColourChange(change: BoardValueChange): change is BoardColourChange {
    return BOARD_COLOUR_SETTINGS.some((setting) => setting === change.setting);
}

function applyBoardChoice(change: BoardChoiceChange): void {
    if (change.setting === "tablePattern") {
        applyTablePattern(change.value);
        return;
    }
    if (change.setting === "tableImage") {
        applyTableImage(change.value);
        return;
    }
    applyTileSet(change.value);
}

export function applyBoardAppearanceChange(change: BoardAppearanceChange): void {
    if ("on" in change) {
        applyBoardAppearance(change.setting, change.on);
        return;
    }
    if (isColourChange(change)) {
        applyBoardColour(change.setting, change.value);
        return;
    }
    applyBoardChoice(change);
}

export function restoreBoardSettings(): void {
    restoreBoardAppearance();
    restoreBoardColours();
    restoreTablePattern();
    restoreTableImage();
    restoreTileSet();
}
