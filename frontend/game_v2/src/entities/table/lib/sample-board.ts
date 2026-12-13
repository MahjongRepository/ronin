import { tableStateToDisplayState } from "@/entities/table/lib/board-mapper";
import {
    type BoardDisplayState,
    type BoardPlayerDisplay,
} from "@/entities/table/model/board-types";
import {
    createInitialPlayerState,
    createInitialTableState,
} from "@/entities/table/model/initial-state";
import { type PlayerState, type TableState } from "@/entities/table/model/types";
import {
    type DiscardTile,
    type HandTile,
    type MeldInput,
    type TileFace,
    meldTiles,
} from "@/entities/tile";

const PLAIN_FIVE_MAN_ID = 17;
const CONCEALED: HandTile = { show: "concealed" };

function faces(list: readonly TileFace[]): HandTile[] {
    return list.map((face) => ({ face, show: "face" }));
}

function concealed(count: number): HandTile[] {
    return Array.from({ length: count }, () => CONCEALED);
}

function discards(list: readonly TileFace[], riichiAt?: number): DiscardTile[] {
    return list.map((face, index) => (index === riichiAt ? { face, riichi: true } : { face }));
}

function laid(melds: readonly MeldInput[]): BoardPlayerDisplay["melds"] {
    return melds.map((meld) => meldTiles(meld));
}

const BOTTOM: BoardPlayerDisplay = {
    discards: discards(["9m", "8m", "4z", "3z", "2z", "9p", "1p", "4m"]),
    drawnTile: { face: "6z", show: "face" },
    hand: faces(["1m", "2m", "3m", "5p", "6p", "7p", "2s"]),
    melds: laid([
        {
            calledTileId: 125,
            callerSeat: 0,
            fromSeat: 2,
            meldType: "pon",
            tileIds: [124, 125, 126],
        },
        { calledTileId: 96, callerSeat: 0, fromSeat: 3, meldType: "chi", tileIds: [96, 100, 104] },
    ]),
};

const RIGHT: BoardPlayerDisplay = {
    discards: discards(["7z", "6z", "1m", "9s", "8p", "2m"]),
    hand: concealed(7),
    melds: laid([
        { calledTileId: 73, callerSeat: 1, fromSeat: 2, meldType: "pon", tileIds: [72, 73, 74] },
        {
            calledTileId: 135,
            callerSeat: 1,
            fromSeat: 3,
            meldType: "open_kan",
            tileIds: [132, 133, 134, 135],
        },
    ]),
};

const TOP: BoardPlayerDisplay = {
    discards: discards(["1z", "2z", "3z", "4z", "9m", "8m", "7m", "1p", "2p", "3p"]),
    hand: concealed(7),
    melds: laid([
        { calledTileId: 84, callerSeat: 2, fromSeat: 1, meldType: "chi", tileIds: [84, 88, 92] },
        {
            calledTileId: null,
            callerSeat: 2,
            fromSeat: null,
            meldType: "closed_kan",
            tileIds: [108, 109, 110, 111],
        },
    ]),
};

const LEFT: BoardPlayerDisplay = {
    discards: discards(["5m", "6m", "7z", "6z", "5z", "9p", "3m"], 5),
    hand: concealed(7),
    melds: laid([
        {
            calledTileId: 114,
            callerSeat: 3,
            fromSeat: 1,
            meldType: "pon",
            tileIds: [112, 113, 114],
        },
        {
            calledTileId: 106,
            callerSeat: 3,
            fromSeat: 2,
            meldType: "pon",
            tileIds: [105, 106, 107],
        },
    ]),
};

function player(seat: number, name: string, score: number): PlayerState {
    return createInitialPlayerState({ isAiPlayer: false, name, score, seat });
}

function sampleTable(): TableState {
    return {
        ...createInitialTableState(),
        currentPlayerSeat: 0,
        doraIndicators: [PLAIN_FIVE_MAN_ID],
        phase: "in_round",
        players: [
            player(0, "Alice", 25_000),
            player(1, "Bob", 32_300),
            player(2, "Charlie", 18_700),
            { ...player(3, "Diana", 23_000), isRiichi: true },
        ],
        riichiSticks: 1,
        tilesRemaining: 42,
    };
}

/**
 * A mid-game board seen from the bottom seat, its turn: hands, melds, rivers, the centre and the plates. Built anew
 * on each call, so its words and wind letters follow the page's current language and wind script.
 */
export function sampleBoardState(): BoardDisplayState {
    const mapped = tableStateToDisplayState(sampleTable(), { bottomSeat: 0, reveal: "bottom" });
    if (mapped === null) {
        throw new Error("the sample board seats four players");
    }
    return { ...mapped, players: [BOTTOM, RIGHT, TOP, LEFT] };
}
