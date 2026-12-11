import { holdsSeat } from "@/entities/session";
import { STICKER_MS } from "@/entities/table";
import { type ParsedServerMessage, buildStickerMessage } from "@/shared/protocol";

import { type ClientStep, type LiveClient, type ShownSticker } from "./types";

type StickerMessage = Extract<ParsedServerMessage, { type: "sticker" }>;

/** The key the sticker button renders, so Escape focuses it back as the picker closes. */
export const STICKERS_FOCUS_KEY = "stickers";

/** How long after sending a sticker the seat waits to send its next, as the button's ring shows. */
export const STICKER_COOLDOWN_MS = 10_000;

/** The stickers after a seat's sticker arrives: it replaces the seat's shown one and shows for its time from now. */
export function liveStickers(state: LiveClient, message: StickerMessage): readonly ShownSticker[] {
    const { character, seat, sticker } = message;
    const shown = {
        at: state.now,
        character,
        lateMs: 0,
        seat,
        sticker,
        until: state.now + STICKER_MS,
    };
    return [...state.stickers.filter((kept) => kept.seat !== seat), shown];
}

/** The stickers shown at logical time `at`: those whose time is past gone, the same list when none is. */
export function stickersAt(stickers: readonly ShownSticker[], at: number): readonly ShownSticker[] {
    const shown = stickers.filter((sticker) => at < sticker.until);
    return shown.length === stickers.length ? stickers : shown;
}

/** When the seat may send its next sticker at logical time `at`: null once that time came. */
export function stickerReadyAtAfter(readyAt: number | null, at: number): number | null {
    return readyAt !== null && at >= readyAt ? null : readyAt;
}

/** Whether the seat may send a sticker now: it holds its seat while the game plays, and its last one cooled down. */
export function takesSticker(state: LiveClient): boolean {
    const { now, session, stickerReadyAt, table, viewerSeat } = state;
    const playing = table.phase === "in_round" || table.phase === "round_ended";
    return (
        holdsSeat(session) &&
        viewerSeat !== null &&
        playing &&
        (stickerReadyAt === null || now >= stickerReadyAt)
    );
}

/** Send a sticker of the seat's set and start its cooldown, or change nothing while the seat may not. */
export function sendStickerStep(state: LiveClient, sticker: number): ClientStep<LiveClient> {
    if (!takesSticker(state)) {
        return { effects: [], state };
    }
    return {
        effects: [{ message: buildStickerMessage(sticker), type: "send" }],
        state: { ...state, stickerReadyAt: state.now + STICKER_COOLDOWN_MS },
    };
}
