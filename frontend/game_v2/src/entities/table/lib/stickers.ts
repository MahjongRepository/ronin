import { type CharacterId, characterName, characterStickers } from "@ronin/shared/characters";

import { seatPosition } from "@/entities/table/lib/seat-position";
import { type BoardSticker } from "@/entities/table/model/board-types";
import { type Seating } from "@/shared/game-mode";
import { isMessageKey, t } from "@/shared/i18n";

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

/** How long a sticker shows beside its sender's plate: the card plays its whole animation, a fade last, in this time. */
export const STICKER_MS = 3000;

/** How far a sticker's card stands off its sender's plate's pill, on the field side (px). */
export const STICKER_PLATE_GAP = 6;

/**
 * The side of the square by an opponent's plate whose corner anchors the plate's sticker control, which grows from it
 * into the table (px).
 */
export const STICKER_MUTE_SIZE = 28;

/**
 * The smallest side any sticker is drawn at: the widest kaomoji at the text's 10px floor, inside both rims, with room
 * to spare for the players' system fonts (px).
 */
export const STICKER_SIDE_MIN = 64;

/** A sticker's card's side, in river tiles, less STICKER_SIDE_OFFSET: it grows faster than the board. */
export const STICKER_SIDE_TILES = 3.8;

/** What a card's side gives back from its river tiles, so laptop cards stay smaller than desktop ones (px). */
export const STICKER_SIDE_OFFSET = 55;

/** The largest a sticker's card's side grows on a large board (px). */
export const STICKER_SIDE_MAX = 216;

/** A picker sticker's side as a share of the card's: six of them share the room, each still a tap target. */
export const STICKER_PICKER_SHARE = 2 / 3;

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

function boardSticker(
    sent: SeatSticker,
    bottomSeat: number,
    seating: Seating,
): BoardSticker | null {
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
        position: seatPosition(seating, bottomSeat, seat),
    };
}

/** The stickers as the board shows them, each beside its sender's plate on the field side, from the seat at the bottom; an unknown id shows none. */
export function boardStickers(
    stickers: readonly SeatSticker[],
    bottomSeat: number,
    seating: Seating,
): BoardSticker[] {
    return stickers
        .map((sent) => boardSticker(sent, bottomSeat, seating))
        .filter((shown) => shown !== null);
}
