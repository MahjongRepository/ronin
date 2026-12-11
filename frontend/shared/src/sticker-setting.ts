export interface StickerSetting {
    readonly stickers: boolean;
}

export const STICKER_SETTING_KEY = "ronin.v2.stickers";
export const DEFAULT_STICKER_SETTING: StickerSetting = { stickers: true };

export function readStickerSetting(stored: unknown): StickerSetting {
    if (
        typeof stored !== "object" ||
        stored === null ||
        !("stickers" in stored) ||
        typeof stored.stickers !== "boolean"
    ) {
        return DEFAULT_STICKER_SETTING;
    }
    return { stickers: stored.stickers };
}
