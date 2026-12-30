import { MELD_TYPE, type ParsedServerMessage, tileType } from "@/shared/protocol";

type NoYakuDiscards = Extract<ParsedServerMessage, { type: "turn" }>["noYakuDiscards"];

/**
 * The waits an ordinary ron scores no yaku on, as the server judged them for the viewer's seat: those each discard of
 * its open turn would leave, and those of its hand without the draw. Empty too where the server judged nothing.
 */
export interface NoYaku {
    readonly afterDiscard: NoYakuDiscards;
    readonly settled: readonly number[];
}

export const NO_YAKU_JUDGED_NOWHERE: NoYaku = { afterDiscard: [], settled: [] };

export function noYakuLeftBy({ afterDiscard }: NoYaku, tileId: number): readonly number[] {
    return afterDiscard.find(({ discard }) => discard === tileType(tileId))?.waits ?? [];
}

/** The hand as a discard of `tileId` leaves it: a North set aside or a tile added to a pon leaves it the same waits. */
function handWithout(noYaku: NoYaku, tileId: number): NoYaku {
    return { afterDiscard: [], settled: noYakuLeftBy(noYaku, tileId) };
}

/** Drawing the tile of a kind and discarding that kind leave one hand, so a draw's own entry judges the hand before it. */
export function noYakuAfter(
    noYaku: NoYaku,
    message: ParsedServerMessage,
    viewerSeat: number | null,
): NoYaku {
    switch (message.type) {
        case "game_started":
        case "round_started": {
            return NO_YAKU_JUDGED_NOWHERE;
        }
        case "game_reconnected": {
            return { afterDiscard: [], settled: message.noYakuWaits };
        }
        case "draw": {
            const drawn = { afterDiscard: message.noYakuDiscards, settled: [] };
            return { ...drawn, settled: noYakuLeftBy(drawn, message.tileId) };
        }
        case "turn": {
            return { afterDiscard: message.noYakuDiscards, settled: [] };
        }
        case "discard": {
            if (message.seat !== viewerSeat) {
                return noYaku;
            }
            return message.isRiichi ? NO_YAKU_JUDGED_NOWHERE : handWithout(noYaku, message.tileId);
        }
        case "nuki": {
            return message.seat === viewerSeat ? handWithout(noYaku, message.tileId) : noYaku;
        }
        case "meld": {
            return message.callerSeat === viewerSeat && message.meldType === MELD_TYPE.ADDED_KAN
                ? handWithout(noYaku, message.addedTileId)
                : noYaku;
        }
        default: {
            return noYaku;
        }
    }
}
