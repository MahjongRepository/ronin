import { type CharacterId, characterName, characterStickers } from "@ronin/shared/characters";

import {
    type BoardSticker,
    SEAT_POSITIONS,
    type SeatPosition,
} from "@/entities/table/model/board-types";
import { isMessageKey, t } from "@/shared/i18n";
import { seatDistance } from "@/shared/protocol";

/** A sticker a seat sent: the seat, its character, the sticker's id in that character's set, and when it arrived. */
export interface SeatSticker {
    readonly seat: number;
    readonly character: CharacterId;
    readonly sticker: number;
    readonly at: number;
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

/** The tallest a sticker's card stands, in river tiles; its width follows its kaomoji. */
export const STICKER_CAP_TILES = 2;

function boardSticker(sent: SeatSticker, bottomSeat: number): BoardSticker | null {
    const { at, character, seat, sticker } = sent;
    const face = characterStickers(character)[sticker - 1];
    const name = characterName(character);
    const key = `sticker.${name}.${sticker}`;
    if (face === undefined || !isMessageKey(key)) {
        return null;
    }
    return {
        character: name,
        face,
        key: `${seat}-${at}`,
        label: t(key),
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
