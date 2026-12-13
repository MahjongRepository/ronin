import { type BoardAppearanceSetting, applyBoardAppearance } from "@ronin/shared/board-appearance";
import { type LocalStore, localStore } from "@ronin/shared/local-store";

export const BOARD_COLOUR_SETTINGS = ["tableColour", "backColour"] as const;
export type BoardColourSetting = (typeof BOARD_COLOUR_SETTINGS)[number];
export type BoardAppearanceChange =
    | { readonly setting: BoardAppearanceSetting; readonly on: boolean }
    | { readonly setting: BoardColourSetting; readonly value: string };
export type SetBoardAppearance = (change: BoardAppearanceChange) => void;

export type BoardColourPresetName =
    | "default"
    | "blue"
    | "burgundy"
    | "charcoal"
    | "teal"
    | "red"
    | "green"
    | "ivory";

export interface BoardColourPreset {
    readonly name: BoardColourPresetName;
    readonly value: string;
}

export const BOARD_COLOUR_PRESETS: Readonly<
    Record<BoardColourSetting, readonly BoardColourPreset[]>
> = {
    backColour: [
        { name: "default", value: "#dcb547" },
        { name: "red", value: "#b83a3a" },
        { name: "blue", value: "#3567a8" },
        { name: "green", value: "#3f8a5a" },
        { name: "ivory", value: "#efe6c8" },
    ],
    tableColour: [
        { name: "default", value: "#23513e" },
        { name: "blue", value: "#1f4466" },
        { name: "burgundy", value: "#5a2230" },
        { name: "charcoal", value: "#2e3236" },
        { name: "teal", value: "#1d5a5c" },
    ],
};

const BACK_LIGHT_TOWARD_WHITE = 0.2;
const BACK_RIM_TOWARD_WHITE = 0.33;
const BACK_SHADE_TOWARD_BLACK = 0.12;
const BACK_END_TOWARD_BLACK = 0.32;

const TABLE_PROPERTY = "--ronin-table-fill";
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

export function normalizeBoardColour(value: string): string | null {
    const lower = value.trim().toLowerCase();
    return HEX_COLOUR.test(lower) ? lower : null;
}

function defaultColour(setting: BoardColourSetting): string {
    return BOARD_COLOUR_PRESETS[setting][0].value;
}

function mixToward(hex: string, target: number, weight: number): string {
    const mixed = [1, 3, 5].map((start) => {
        const channel = Number.parseInt(hex.slice(start, start + 2), 16);
        return Math.round(channel + (target - channel) * weight)
            .toString(16)
            .padStart(2, "0");
    });
    return `#${mixed.join("")}`;
}

function backProperties(base: string): readonly (readonly [string, string])[] {
    return [
        [BACK_PROPERTY, base],
        [BACK_LIGHT_PROPERTY, mixToward(base, 255, BACK_LIGHT_TOWARD_WHITE)],
        [BACK_SHADE_PROPERTY, mixToward(base, 0, BACK_SHADE_TOWARD_BLACK)],
        [BACK_END_PROPERTY, mixToward(base, 0, BACK_END_TOWARD_BLACK)],
        [BACK_RIM_PROPERTY, mixToward(base, 255, BACK_RIM_TOWARD_WHITE)],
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
        return;
    }
    style.setProperty(TABLE_PROPERTY, colour);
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
    applyBoardColour(change.setting, change.value);
}
