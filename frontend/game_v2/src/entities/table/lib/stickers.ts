import { type CharacterId, characterName, characterStickers } from "@ronin/shared/characters";

import {
    type BoardSticker,
    SEAT_POSITIONS,
    type SeatPosition,
} from "@/entities/table/model/board-types";
import { isMessageKey, t } from "@/shared/i18n";
import { seatDistance } from "@/shared/protocol";

/**
 * A sticker a seat sent: the seat, its character, the sticker's id in that character's set, when its showing starts
 * (arrival in live play, the paced due time when observed), and how far past that start the board first drew it, which
 * its card's animation skips so it still ends its fade on time.
 */
export interface SeatSticker {
    readonly seat: number;
    readonly character: CharacterId;
    readonly sticker: number;
    readonly at: number;
    readonly lateMs: number;
}

/** How long a sticker shows by its sender's plate: the card plays its whole animation, a fade last, in this time. */
export const STICKER_MS = 3000;

/**
 * Where a sticker's card stands from its sender's plate's centre, in river tiles: along the plate's line, and out
 * from it toward the seat's hand (negative toward the centre), in the plate's turned frame.
 */
export const STICKER_SPOTS: Readonly<Record<SeatPosition, readonly [number, number]>> = {
    bottom: [0, 0],
    left: [0, 0],
    right: [0, 0],
    top: [0, 0],
};

/** A sticker's card's side, in river tiles: one square for every sticker, the widest kaomoji on one line inside it. */
export const STICKER_SIDE_TILES = 5;

/** The largest a sticker's card's side grows on a large board (px). */
export const STICKER_SIDE_MAX = 160;

/** A sticker of a character's set as it is drawn: its id, its kaomoji and its spoken label. */
export interface StickerFace {
    readonly sticker: number;
    readonly face: string;
    readonly label: string;
}

function stickerFace(character: CharacterId, sticker: number): StickerFace | null {
    const face = characterStickers(character)[sticker - 1];
    const key = `sticker.${characterName(character)}.${sticker}`;
    return face === undefined || !isMessageKey(key) ? null : { face, label: t(key), sticker };
}

/** A character's whole set of stickers, in their ids' order. */
export function characterStickerFaces(character: CharacterId): StickerFace[] {
    return characterStickers(character)
        .map((_face, index) => stickerFace(character, index + 1))
        .filter((shown) => shown !== null);
}

function boardSticker(sent: SeatSticker, bottomSeat: number): BoardSticker | null {
    const { at, character, lateMs, seat, sticker } = sent;
    const shown = stickerFace(character, sticker);
    if (shown === null) {
        return null;
    }
    return {
        character: characterName(character),
        face: shown.face,
        key: `${seat}-${at}`,
        label: shown.label,
        lateMs,
        position: SEAT_POSITIONS[seatDistance(bottomSeat, seat)],
    };
}

/** The stickers as the board shows them, each by its sender's plate from the seat at the bottom; an unknown id shows none. */
export function boardStickers(
    stickers: readonly SeatSticker[],
    bottomSeat: number,
): BoardSticker[] {
    return stickers.map((sent) => boardSticker(sent, bottomSeat)).filter((shown) => shown !== null);
}
