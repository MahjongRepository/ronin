import { STICKER_MS } from "@/entities/table";
import { type ParsedServerMessage } from "@/shared/protocol";

import { type LiveClient, type ShownSticker } from "./types";

type StickerMessage = Extract<ParsedServerMessage, { type: "sticker" }>;

/** The stickers after a seat's sticker arrives: it replaces the seat's shown one and shows for its time from now. */
export function liveStickers(state: LiveClient, message: StickerMessage): readonly ShownSticker[] {
    const { character, seat, sticker } = message;
    const shown = { at: state.now, character, seat, sticker, until: state.now + STICKER_MS };
    return [...state.stickers.filter((kept) => kept.seat !== seat), shown];
}

/** The stickers shown at logical time `at`: those whose time is past gone, the same list when none is. */
export function stickersAt(stickers: readonly ShownSticker[], at: number): readonly ShownSticker[] {
    const shown = stickers.filter((sticker) => at < sticker.until);
    return shown.length === stickers.length ? stickers : shown;
}
