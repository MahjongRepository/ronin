import { holdsSeat } from "@/entities/session";
import { STICKER_MS } from "@/entities/table";
import { type ParsedServerMessage, buildStickerMessage } from "@/shared/protocol";

import { type ClientStep, type LiveClient, type LocalIntent, type ShownSticker } from "./types";

type StickerMessage = Extract<ParsedServerMessage, { type: "sticker" }>;

/** The key the sticker button renders, so Escape focuses it back as the picker closes. */
export const STICKERS_FOCUS_KEY = "stickers";

/** How long after sending a sticker the seat waits to send its next, as the button's ring shows. */
export const STICKER_COOLDOWN_MS = 10_000;

/** The stickers after a seat's sticker arrives: it replaces the seat's shown one and shows for its time from now. */
function liveStickers(state: LiveClient, message: StickerMessage): readonly ShownSticker[] {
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

/** The client after a server message, for its stickers: a sticker from a seat the player hid is dropped, any other shows. */
export function withStickerMessage(state: LiveClient, message: ParsedServerMessage): LiveClient {
    if (message.type !== "sticker" || state.stickerMutedSeats.includes(message.seat)) {
        return state;
    }
    return { ...state, stickers: liveStickers(state, message) };
}

/** A sticker intent's step: send one of the seat's own, or hide or show again another seat's, which sends nothing. */
export function stickerIntentStep(
    state: LiveClient,
    intent: Extract<LocalIntent, { readonly type: "send_sticker" | "toggle_sticker_mute" }>,
): ClientStep<LiveClient> {
    return intent.type === "send_sticker"
        ? sendStickerStep(state, intent.sticker)
        : { effects: [], state: toggleStickerMute(state, intent.seat) };
}

/** Hide a seat's stickers for the rest of the game, its card showing gone at once, or show its later ones again. */
function toggleStickerMute(state: LiveClient, seat: number): LiveClient {
    const muted = state.stickerMutedSeats;
    if (muted.includes(seat)) {
        return { ...state, stickerMutedSeats: muted.filter((kept) => kept !== seat) };
    }
    return {
        ...state,
        stickerMutedSeats: [...muted, seat],
        stickers: state.stickers.filter((sticker) => sticker.seat !== seat),
    };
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

/** Whether the seat may send a sticker now: it holds its seat while the game plays, unfrozen, and its last one cooled down. */
export function takesSticker(state: LiveClient): boolean {
    const { now, returnWaitSeconds, session, stickerReadyAt, table, viewerSeat } = state;
    const playing = table.phase === "in_round" || table.phase === "round_ended";
    return (
        holdsSeat(session) &&
        viewerSeat !== null &&
        playing &&
        returnWaitSeconds === null &&
        (stickerReadyAt === null || now >= stickerReadyAt)
    );
}

/** Send a sticker of the seat's set and start its cooldown, or change nothing while the seat may not. */
function sendStickerStep(state: LiveClient, sticker: number): ClientStep<LiveClient> {
    if (!takesSticker(state)) {
        return { effects: [], state };
    }
    return {
        effects: [{ message: buildStickerMessage(sticker), type: "send" }],
        state: { ...state, stickerReadyAt: state.now + STICKER_COOLDOWN_MS },
    };
}
