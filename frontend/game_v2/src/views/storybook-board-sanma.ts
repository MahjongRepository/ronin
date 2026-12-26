import {
    type BoardDisplayState,
    type MeldRecord,
    type PlayerState,
    type RoundEndTable,
    type TableState,
    createInitialPlayerState,
    createInitialTableState,
    extractRoundEndResult,
    seatEntry,
    tableStateToDisplayState,
} from "@/entities/table";
import { SANMA } from "@/shared/game-mode";
import { SEAT_CONTROL_REASON, WIRE_KEY, parseRoundEnd, tileTypeCopies } from "@/shared/protocol";

export const SANMA_STORIES = [
    "sanma_spread",
    "sanma_spread_top_vacant",
    "sanma_spread_right_vacant",
    "sanma_norths_bottom",
    "sanma_norths_right",
    "sanma_norths_top",
    "sanma_norths_left",
    "sanma_full",
    "sanma_full_top_vacant",
    "sanma_full_right_vacant",
    "sanma_closed",
    "sanma_closed_top_vacant",
] as const;

export type SanmaStory = (typeof SANMA_STORIES)[number];

export const SANMA_STORY_LABELS: Readonly<Record<SanmaStory, string>> = {
    sanma_closed: "Sanma: closed hands with their drawn tile, four Norths a seat, left vacant",
    sanma_closed_top_vacant:
        "Sanma: closed hands with their drawn tile, four Norths a seat, top vacant",
    sanma_full: "Sanma: everything full, four Norths a seat, left vacant",
    sanma_full_right_vacant: "Sanma: everything full, four Norths a seat, right vacant",
    sanma_full_top_vacant: "Sanma: everything full, four Norths a seat, top vacant",
    sanma_norths_bottom: "Sanma: four Norths, own seat",
    sanma_norths_left: "Sanma: four Norths, left seat, top vacant",
    sanma_norths_right: "Sanma: four Norths, right seat",
    sanma_norths_top: "Sanma: four Norths, top seat, right vacant",
    sanma_spread: "Sanma: Norths at every seat, left vacant",
    sanma_spread_right_vacant: "Sanma: Norths at every seat, right vacant",
    sanma_spread_top_vacant: "Sanma: Norths at every seat, top vacant",
};

const NORTH_KIND = 30;
const NORTHS = tileTypeCopies(NORTH_KIND);
const NEXT_SEAT = 1;
const PREVIOUS_SEAT = 2;

const FIRST_DEALER_FOR = { leftVacant: 0, rightVacant: 1, topVacant: 2 } as const;

const WALL_WITHOUT_NORTHS = SANMA.tileKinds
    .filter((kind) => kind !== NORTH_KIND)
    .flatMap(tileTypeCopies);
const RIVER_STRIDE = 5;
const LONGEST_RIVER = 20;

function tileAt(tileIds: readonly number[], index: number): number {
    const tileId = tileIds[index];
    if (tileId === undefined) {
        throw new Error(`No tile ${index} in a list of ${tileIds.length}`);
    }
    return tileId;
}

function river(seat: number, length: number, riichiAt: number | null): PlayerState["discards"] {
    return Array.from({ length }, (_unused, index) => ({
        isRiichi: index === riichiAt,
        isTsumogiri: false,
        tileId: tileAt(
            WALL_WITHOUT_NORTHS,
            ((seat * LONGEST_RIVER + index) * RIVER_STRIDE) % WALL_WITHOUT_NORTHS.length,
        ),
    }));
}

const OPEN_HAND = [0, 32, 36, 40, 44, 52, 56, 60, 76, 80, 84, 108, 109];
const DRAWN_TILE = 132;

function kan(seat: number, kind: number, fedFrom: number): MeldRecord {
    const tileIds = tileTypeCopies(kind);
    return {
        calledTileId: tileAt(tileIds, 1),
        callerSeat: seat,
        fromSeat: (seat + fedFrom) % SANMA.seatCount,
        meldType: "open_kan",
        tileIds,
    };
}

interface MeldKinds {
    readonly added: number;
    readonly closed: number;
    readonly open: number;
    readonly pon: number;
}

const DECLARER_MELDS: MeldKinds = { added: 18, closed: 8, open: 13, pon: 33 };

const FULL_TABLE_MELDS: readonly MeldKinds[] = [
    DECLARER_MELDS,
    { added: 9, closed: 0, open: 22, pon: 32 },
    { added: 26, closed: 31, open: 17, pon: 27 },
];

function fourMelds(seat: number, kinds: MeldKinds = DECLARER_MELDS): readonly MeldRecord[] {
    const closed = tileTypeCopies(kinds.closed);
    const added = tileTypeCopies(kinds.added);
    const pon = tileTypeCopies(kinds.pon).slice(0, 3);
    return [
        {
            calledTileId: null,
            callerSeat: seat,
            fromSeat: null,
            meldType: "closed_kan",
            tileIds: closed,
        },
        kan(seat, kinds.open, PREVIOUS_SEAT),
        {
            addedTileId: tileAt(added, 3),
            calledTileId: tileAt(added, 1),
            callerSeat: seat,
            fromSeat: (seat + NEXT_SEAT) % SANMA.seatCount,
            meldType: "added_kan",
            tileIds: added,
        },
        {
            calledTileId: tileAt(pon, 1),
            callerSeat: seat,
            fromSeat: (seat + PREVIOUS_SEAT) % SANMA.seatCount,
            meldType: "pon",
            tileIds: pon,
        },
    ];
}

function player(seat: number, name: string, score: number): PlayerState {
    return createInitialPlayerState({ isAiPlayer: false, name, score, seat });
}

const LONG_NAMES: readonly PlayerState[] = [
    player(0, "Bartholomew Featherstonehaugh", 61_300),
    { ...player(1, "Wolfeschlegelsteinhausenberger", -2600), aiStandIn: SEAT_CONTROL_REASON.LEFT },
    { ...player(2, "ai-tsumogiri-2", 46_300), isAiPlayer: true },
];

function table(state: Partial<TableState>): TableState {
    return { ...createInitialTableState(), mode: SANMA, ...state };
}

function northsStory(declarer: number, firstDealerSeat: number): TableState {
    return table({
        dealerSeat: (firstDealerSeat + PREVIOUS_SEAT) % SANMA.seatCount,
        doraIndicators: [0, 32, 72, 108, 128],
        firstDealerSeat,
        lastDiscardSeat: PREVIOUS_SEAT,
        players: LONG_NAMES.map((seated) => {
            const { seat } = seated;
            const isDeclarer = seat === declarer;
            return {
                ...seated,
                concealedCount: 0,
                discards: river(seat, LONGEST_RIVER, 15),
                drawnTileId: DRAWN_TILE,
                isRiichi: !isDeclarer,
                melds: isDeclarer ? fourMelds(seat) : [],
                norths: isDeclarer ? NORTHS : [],
                tiles: isDeclarer ? [40, DRAWN_TILE] : [...OPEN_HAND, DRAWN_TILE],
            };
        }),
        revealedSeats: [0, 1, 2],
        riichiSticks: 2,
        roundInWind: 3,
        roundWind: 1,
        ruleChanges: {},
    });
}

function fullStory(firstDealerSeat: number): TableState {
    return table({
        currentPlayerSeat: 0,
        dealerSeat: (firstDealerSeat + PREVIOUS_SEAT) % SANMA.seatCount,
        doraIndicators: [0, 32, 72, 108, 128],
        firstDealerSeat,
        honbaSticks: 2,
        lastDiscardSeat: PREVIOUS_SEAT,
        players: LONG_NAMES.map((seated) => {
            const { seat } = seated;
            return {
                ...seated,
                concealedCount: seat === 0 ? 0 : 1,
                discards: river(seat, LONGEST_RIVER, 15),
                drawnTileId: seat === 0 ? DRAWN_TILE : null,
                isRiichi: true,
                melds: fourMelds(seat, FULL_TABLE_MELDS[seat]),
                norths: NORTHS,
                tiles: seat === 0 ? [40, DRAWN_TILE] : [],
            };
        }),
        riichiSticks: 3,
        roundInWind: 3,
        roundWind: 1,
        ruleChanges: {},
        tilesRemaining: 3,
    });
}

const SPREAD = table({
    currentPlayerSeat: 0,
    doraIndicators: [52],
    lastDiscardSeat: PREVIOUS_SEAT,
    players: [
        {
            ...player(0, "Alice", 35_000),
            discards: river(0, 8, null),
            drawnTileId: DRAWN_TILE,
            norths: NORTHS.slice(0, 1),
            tiles: [...OPEN_HAND, DRAWN_TILE],
        },
        {
            ...player(1, "Bob", 41_300),
            concealedCount: 10,
            discards: river(1, 9, null),
            melds: fourMelds(1).slice(3),
            norths: NORTHS.slice(1, 3),
        },
        {
            ...player(2, "Charlie", 28_700),
            concealedCount: 13,
            discards: river(2, 9, 6),
            isRiichi: true,
            norths: NORTHS.slice(3),
        },
    ],
    riichiSticks: 1,
    tilesRemaining: 27,
});

function spreadStory(firstDealerSeat: number): TableState {
    return { ...SPREAD, dealerSeat: firstDealerSeat, firstDealerSeat };
}

function withClosedHand(seated: PlayerState): PlayerState {
    const isViewer = seated.seat === 0;
    return {
        ...seated,
        concealedCount: isViewer ? 0 : 13,
        drawnConcealed: !isViewer,
        melds: [],
        tiles: isViewer ? [...OPEN_HAND, DRAWN_TILE] : [],
    };
}

function closedStory(firstDealerSeat: number): TableState {
    const full = fullStory(firstDealerSeat);
    return { ...full, players: full.players.map(withClosedHand) };
}

export const SANMA_TABLES: Readonly<Record<SanmaStory, TableState>> = {
    sanma_closed: closedStory(FIRST_DEALER_FOR.leftVacant),
    sanma_closed_top_vacant: closedStory(FIRST_DEALER_FOR.topVacant),
    sanma_full: fullStory(FIRST_DEALER_FOR.leftVacant),
    sanma_full_right_vacant: fullStory(FIRST_DEALER_FOR.rightVacant),
    sanma_full_top_vacant: fullStory(FIRST_DEALER_FOR.topVacant),
    sanma_norths_bottom: northsStory(0, FIRST_DEALER_FOR.leftVacant),
    sanma_norths_left: northsStory(PREVIOUS_SEAT, FIRST_DEALER_FOR.topVacant),
    sanma_norths_right: northsStory(NEXT_SEAT, FIRST_DEALER_FOR.leftVacant),
    sanma_norths_top: northsStory(NEXT_SEAT, FIRST_DEALER_FOR.rightVacant),
    sanma_spread: SPREAD,
    sanma_spread_right_vacant: spreadStory(FIRST_DEALER_FOR.rightVacant),
    sanma_spread_top_vacant: spreadStory(FIRST_DEALER_FOR.topVacant),
};

export function sanmaBoard(story: SanmaStory): BoardDisplayState {
    const display = tableStateToDisplayState(SANMA_TABLES[story], {
        bottomSeat: 0,
        reveal: "bottom",
    });
    if (display === null) {
        throw new Error("a sanma story seats three players");
    }
    return display;
}

export function sanmaEndTable(story: SanmaStory): TableState {
    return {
        ...SANMA_TABLES[story],
        gameEndResult: {
            standings: [
                { finalScore: 51.3, place: 1, score: 61_300, seat: 0 },
                { finalScore: 6.3, place: 2, score: 46_300, seat: 2 },
                { finalScore: -57.6, place: 3, score: -2600, seat: 1 },
            ],
            winnerSeat: 0,
        },
        gameType: 0,
        phase: "game_ended",
        players: LONG_NAMES,
    };
}

function yaku(yakuId: number, han: number): Readonly<Record<number, number>> {
    return { [WIRE_KEY.YAKU_ID]: yakuId, [WIRE_KEY.HAN]: han, [WIRE_KEY.YAKU_YAKUMAN_COUNT]: 0 };
}

const TSUMO_WIRE = {
    [WIRE_KEY.EVENT_TYPE]: 4,
    [WIRE_KEY.RESULT_TYPE]: 0,
    [WIRE_KEY.RIICHI_STICKS]: 0,
    [WIRE_KEY.DEALER]: 2,
    [WIRE_KEY.DORA_INDICATORS]: [116],
    [WIRE_KEY.WINNER_SEAT]: 1,
    [WIRE_KEY.WINNING_TILE]: 60,
    [WIRE_KEY.HAND_RESULT]: {
        [WIRE_KEY.HAN]: 7,
        [WIRE_KEY.FU]: 30,
        [WIRE_KEY.YAKU]: [yaku(1, 1), yaku(0, 1), yaku(12, 1), yaku(120, 4)],
        [WIRE_KEY.POINTS]: 90,
        [WIRE_KEY.HAND_LIMIT]: "haneman",
    },
    [WIRE_KEY.RIICHI_COLLECTED]: 1,
    [WIRE_KEY.CLOSED_TILES]: [36, 40, 44, 52, 56, 72, 76, 80, 84, 88, 92, 112, 113],
    [WIRE_KEY.MELDS]: [],
    [WIRE_KEY.HONBA_BONUS]: 4,
    [WIRE_KEY.URA_DORA]: [128],
    [WIRE_KEY.SCORES]: { "0": 613, "1": -36, "2": 463 },
    [WIRE_KEY.SCORE_CHANGES]: { "0": -32, "1": 104, "2": -62 },
};

function resultPlayer(
    { isAiPlayer, name, seat }: PlayerState,
    story: SanmaStory,
    scores: Readonly<Record<string, number>>,
): PlayerState {
    const fresh = createInitialPlayerState({
        isAiPlayer,
        name,
        score: seatEntry(scores, seat),
        seat,
    });
    const norths = SANMA_TABLES[story].players.find((other) => other.seat === seat)?.norths ?? [];
    return { ...fresh, norths };
}

export function sanmaResultTable(story: SanmaStory): RoundEndTable {
    const event = parseRoundEnd(TSUMO_WIRE);
    const players = LONG_NAMES.map((seated) => resultPlayer(seated, story, event.scores));
    return {
        firstDealerSeat: SANMA_TABLES[story].firstDealerSeat,
        honbaSticks: 2,
        inStep: true,
        mode: SANMA,
        players,
        result: extractRoundEndResult(event, { players, riichiStickValue: 1000 }),
        roundInWind: 3,
        roundWind: 1,
        ruleChanges: {},
    };
}
