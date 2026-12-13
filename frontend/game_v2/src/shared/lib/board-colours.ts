import { type BoardAppearanceSetting, applyBoardAppearance } from "@ronin/shared/board-appearance";
import { type LocalStore, localStore } from "@ronin/shared/local-store";

import { applyTableImage } from "./table-image";
import { type TablePattern, applyTablePattern } from "./table-pattern";

export const BOARD_COLOUR_SETTINGS = ["tableColour", "backColour"] as const;
export type BoardColourSetting = (typeof BOARD_COLOUR_SETTINGS)[number];
export type BoardAppearanceChange =
    | { readonly setting: BoardAppearanceSetting; readonly on: boolean }
    | { readonly setting: BoardColourSetting; readonly value: string }
    | { readonly setting: "tablePattern"; readonly value: TablePattern }
    | { readonly setting: "tableImage"; readonly value: string | null };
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
    Record<BoardColourSetting, readonly BoardColourPreset[]>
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
const BLACK = 0;
const VERY_LIGHT_LUMA = 0.85;
const VERY_DARK_LUMA = 0.12;

interface ShadeMix {
    readonly target: number;
    readonly weight: number;
}

interface BackShadeMixes {
    readonly light: ShadeMix;
    readonly shade: ShadeMix;
    readonly end: ShadeMix;
    readonly rim: ShadeMix;
}

const MID_BACK_MIXES: BackShadeMixes = {
    end: { target: BLACK, weight: 0.32 },
    light: { target: WHITE, weight: 0.2 },
    rim: { target: WHITE, weight: 0.33 },
    shade: { target: BLACK, weight: 0.12 },
};

const VERY_LIGHT_BACK_MIXES: BackShadeMixes = {
    end: { target: BLACK, weight: 0.36 },
    light: { target: BLACK, weight: 0.05 },
    rim: { target: BLACK, weight: 0.08 },
    shade: { target: BLACK, weight: 0.16 },
};

const VERY_DARK_BACK_MIXES: BackShadeMixes = {
    end: { target: WHITE, weight: 0.04 },
    light: { target: WHITE, weight: 0.2 },
    rim: { target: WHITE, weight: 0.33 },
    shade: { target: WHITE, weight: 0.08 },
};

const TABLE_PROPERTY = "--ronin-table-fill";
const PATTERN_INK_PROPERTIES = [
    "--ronin-table-pattern-ink",
    "--ronin-table-pattern-ink-strong",
] as const;
const LIGHT_TABLE_LUMA = 0.5;
const PATTERN_INK_ON_LIGHT = "var(--ronin-table-pattern-ink-on-light)";
const BACK_PROPERTY = "--ronin-back";
const BACK_LIGHT_PROPERTY = "--ronin-back-light";
const BACK_SHADE_PROPERTY = "--ronin-back-shade";
const BACK_END_PROPERTY = "--ronin-back-end";
const BACK_RIM_PROPERTY = "--ronin-back-rim";
const BACK_PROPERTIES = [
    BACK_PROPERTY,
    BACK_LIGHT_PROPERTY,
    BACK_SHADE_PROPERTY,
    BACK_END_PROPERTY,
    BACK_RIM_PROPERTY,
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

function mixToward(hex: string, { target, weight }: ShadeMix): string {
    const mixed = channelsOf(hex).map((channel) =>
        Math.round(channel + (target - channel) * weight)
            .toString(16)
            .padStart(2, "0"),
    );
    return `#${mixed.join("")}`;
}

function lumaOf(hex: string): number {
    const [red = 0, green = 0, blue = 0] = channelsOf(hex);
    return (0.299 * red + 0.587 * green + 0.114 * blue) / WHITE;
}

function backMixesFor(base: string): BackShadeMixes {
    const luma = lumaOf(base);
    if (luma > VERY_LIGHT_LUMA) {
        return VERY_LIGHT_BACK_MIXES;
    }
    if (luma < VERY_DARK_LUMA) {
        return VERY_DARK_BACK_MIXES;
    }
    return MID_BACK_MIXES;
}

function backProperties(base: string): readonly (readonly [string, string])[] {
    const mixes = backMixesFor(base);
    return [
        [BACK_PROPERTY, base],
        [BACK_LIGHT_PROPERTY, mixToward(base, mixes.light)],
        [BACK_SHADE_PROPERTY, mixToward(base, mixes.shade)],
        [BACK_END_PROPERTY, mixToward(base, mixes.end)],
        [BACK_RIM_PROPERTY, mixToward(base, mixes.rim)],
    ];
}

function colourStore(key: string): LocalStore<string | null> {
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
    if (isDefault) {
        style.removeProperty(TABLE_PROPERTY);
        PATTERN_INK_PROPERTIES.forEach((property) => style.removeProperty(property));
        return;
    }
    style.setProperty(TABLE_PROPERTY, colour);
    const light = lumaOf(colour) > LIGHT_TABLE_LUMA;
    PATTERN_INK_PROPERTIES.forEach((property) => {
        if (light) {
            style.setProperty(property, PATTERN_INK_ON_LIGHT);
        } else {
            style.removeProperty(property);
        }
    });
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

export function applyBoardAppearanceChange(change: BoardAppearanceChange): void {
    if ("on" in change) {
        applyBoardAppearance(change.setting, change.on);
        return;
    }
    if (change.setting === "tablePattern") {
        applyTablePattern(change.value);
        return;
    }
    if (change.setting === "tableImage") {
        applyTableImage(change.value);
        return;
    }
    applyBoardColour(change.setting, change.value);
}
