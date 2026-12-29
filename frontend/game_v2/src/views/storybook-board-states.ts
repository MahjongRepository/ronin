import {
    type BoardCenterInfo,
    type BoardDisplayState,
    type BoardPlayerDisplay,
    type PlayerState,
    createInitialPlayerState,
    createInitialTableState,
    tableStateToDisplayState,
} from "@/entities/table";
import {
    type DiscardTile,
    type HandTile,
    type MeldInput,
    type MeldTile,
    type TileFace,
    doraFaces,
    meldTiles,
} from "@/entities/tile";
import { FOUR_PLAYER } from "@/shared/game-mode";
import { SEAT_CONTROL_REASON } from "@/shared/protocol";

/**
 * The board's hand-written stories, the edge cases no generated scenario reaches: full rivers, the worst case of all
 * at once (every seat with four melds, long rivers, five dora, away seats), the strips' capacity: every opponent's
 * full hand (fourteen faces with the drawn tile apart, or thirteen backs) and legal mixed hands, each seat at one,
 * two and three melds across the three mixed stories, four kans a seat, every kind, whose open and added kans
 * between two kan stories come from every feeder, and four open kans a seat, and a sticker at every
 * seat at once. A board the scenarios reach is a decisions story instead.
 */
export const BOARD_STORIES = [
    "full_rivers",
    "stickers",
    "worst",
    "riichi_latest",
    "riichi_rows",
    "full_hands",
    "concealed_hands",
    "mixed_hands_a",
    "mixed_hands_b",
    "mixed_hands_c",
    "kans_a",
    "kans_b",
    "kans_c",
    "early_round",
] as const;

export type BoardStory = (typeof BOARD_STORIES)[number];

export const BOARD_STORY_LABELS: Readonly<Record<BoardStory, string>> = {
    concealed_hands: "Concealed hands",
    early_round: "Early round",
    full_hands: "Full hands",
    full_rivers: "Full rivers",
    kans_a: "Kans A",
    kans_b: "Kans B",
    kans_c: "Kans C",
    mixed_hands_a: "Mixed hands A",
    mixed_hands_b: "Mixed hands B",
    mixed_hands_c: "Mixed hands C",
    riichi_latest: "Riichi just discarded",
    riichi_rows: "Riichi at every seat",
    stickers: "Stickers at every seat",
    worst: "Worst case",
};

/** The capacity stories, drawn as a played board's row (its furiten slot kept), as the live game draws it. */
export const PLAYED_ROW_STORIES: ReadonlySet<string> = new Set([
    "full_hands",
    "concealed_hands",
    "mixed_hands_a",
    "mixed_hands_b",
    "mixed_hands_c",
    "kans_a",
    "kans_b",
    "kans_c",
]);

export const DEFAULT_STORY: BoardStory = "full_rivers";

const bottomHand: HandTile[] = [
    { face: "1m", show: "face" },
    { face: "2m", show: "face" },
    { face: "3m", show: "face" },
    { face: "5p", show: "face" },
    { face: "6p", show: "face" },
    { face: "7p", show: "face" },
    { face: "2s", show: "face" },
];
const bottomDrawn: HandTile = { face: "6z", show: "face" };
const bottomMelds: MeldInput[] = [
    { calledTileId: 125, callerSeat: 0, fromSeat: 2, meldType: "pon", tileIds: [124, 125, 126] },
    { calledTileId: 96, callerSeat: 0, fromSeat: 3, meldType: "chi", tileIds: [96, 100, 104] },
];
const bottomDiscards: DiscardTile[] = [
    { face: "9m" },
    { face: "8m" },
    { face: "4z" },
    { face: "3z" },
    { face: "2z" },
    { face: "9p" },
    { face: "1p" },
    { face: "4m" },
];

const rightHand: HandTile[] = [
    { face: "1p", show: "face" },
    { face: "2p", show: "face" },
    { face: "3p", show: "face" },
    { face: "4p", show: "face" },
    { face: "6p", show: "face" },
    { face: "7p", show: "face" },
];
const rightMelds: MeldInput[] = [
    { calledTileId: 73, callerSeat: 1, fromSeat: 2, meldType: "pon", tileIds: [72, 73, 74] },
    {
        calledTileId: 135,
        callerSeat: 1,
        fromSeat: 3,
        meldType: "open_kan",
        tileIds: [132, 133, 134, 135],
    },
];
const rightDiscards: DiscardTile[] = [
    { face: "7z" },
    { face: "6z" },
    { face: "1m" },
    { face: "9s" },
    { face: "8p" },
    { face: "2m" },
];

const topHand: HandTile[] = [
    { face: "1m", show: "face" },
    { face: "2m", show: "face" },
    { face: "4m", show: "face" },
    { face: "5m", show: "face" },
    { face: "7p", show: "face" },
    { face: "8p", show: "face" },
];
const topMelds: MeldInput[] = [
    { calledTileId: 84, callerSeat: 2, fromSeat: 1, meldType: "chi", tileIds: [84, 88, 92] },
    {
        calledTileId: null,
        callerSeat: 2,
        fromSeat: null,
        meldType: "closed_kan",
        tileIds: [108, 109, 110, 111],
    },
];
const topDiscards: DiscardTile[] = [
    { face: "1z" },
    { face: "2z" },
    { face: "3z" },
    { face: "4z" },
    { face: "9m" },
    { face: "8m" },
    { face: "7m" },
    { face: "1p" },
    { face: "2p" },
    { face: "3p" },
];

const leftHand: HandTile[] = [
    { face: "3m", show: "face" },
    { face: "4m", show: "face" },
    { face: "5m", show: "face" },
    { face: "7m", show: "face" },
    { face: "8m", show: "face" },
    { face: "9m", show: "face" },
    { face: "1p", show: "face" },
];
const leftMelds: MeldInput[] = [
    { calledTileId: 114, callerSeat: 3, fromSeat: 1, meldType: "pon", tileIds: [112, 113, 114] },
    { calledTileId: 104, callerSeat: 3, fromSeat: 2, meldType: "pon", tileIds: [104, 105, 106] },
];
const leftDiscards: DiscardTile[] = [
    { face: "5m" },
    { face: "6m" },
    { face: "7z" },
    { face: "6z" },
    { face: "5z" },
    { face: "9p", riichi: true },
    { face: "3m" },
];

function turnedIndicators(
    doraIndicators: readonly TileFace[],
): Pick<BoardCenterInfo, "doraIndicators" | "doraKinds"> {
    return { doraIndicators, doraKinds: doraFaces(doraIndicators, FOUR_PLAYER) };
}

const ALL_INDICATORS = turnedIndicators(["5m", "3p", "7s", "2z", "9m"]);

const mockCenter: BoardCenterInfo = {
    ...turnedIndicators(["5m"]),
    honbaSticks: 0,
    riichiSticks: 1,
    roundDisplay: "East 1",
    tilesRemaining: 42,
    wallRunningOut: false,
};

type SeatPlayers = readonly [PlayerState, PlayerState, PlayerState, PlayerState];

/** The nameplates the board mapper gives four mock players, seat 0 at the bottom, the seat named current to play. */
function mockNameplates(
    players: SeatPlayers,
    currentPlayerSeat: number,
): BoardDisplayState["nameplates"] {
    const table = { ...createInitialTableState(), currentPlayerSeat, players };
    const display = tableStateToDisplayState(table, { bottomSeat: 0, reveal: "all" });
    if (display === null) {
        throw new Error("mock nameplates need four players");
    }
    return display.nameplates;
}

function mockRiichiPlayer(seat: number, name: string, score: number): PlayerState {
    return {
        ...createInitialPlayerState({ isAiPlayer: false, name, score, seat }),
        isRiichi: true,
    };
}

const riverPlates = mockNameplates(
    [
        mockRiichiPlayer(0, "Alice", 25_000),
        { ...mockRiichiPlayer(1, "Bob", 32_300), isRiichi: false },
        mockRiichiPlayer(2, "Charlie", 18_700),
        mockRiichiPlayer(3, "Diana", 24_000),
    ],
    1,
);

/**
 * The worst case's plates: names too long for any plate, an AI player seated from the start, one standing in for a
 * human who left and one for a human who never came, every seat in riichi, and scores far apart.
 */
const worstPlates = mockNameplates(
    [
        mockRiichiPlayer(0, "Bartholomew Featherstonehaugh", 41_300),
        {
            ...mockRiichiPlayer(1, "Wolfeschlegelsteinhausenberger", -2600),
            aiStandIn: SEAT_CONTROL_REASON.LEFT,
        },
        { ...mockRiichiPlayer(2, "ai-medium-2", 7000), isAiPlayer: true },
        {
            ...mockRiichiPlayer(3, "Maximiliana Ostrogradskaya", 54_300),
            aiStandIn: SEAT_CONTROL_REASON.ABSENT,
        },
    ],
    3,
);

function laid(melds: readonly MeldInput[]): MeldTile[][] {
    return melds.map((meld) => meldTiles(meld));
}

type SeatlessPlayer = Omit<BoardPlayerDisplay, "position">;

function fourSeats([bottom, right, top, left]: readonly [
    SeatlessPlayer,
    SeatlessPlayer,
    SeatlessPlayer,
    SeatlessPlayer,
]): readonly BoardPlayerDisplay[] {
    return [
        { ...bottom, position: "bottom" },
        { ...right, position: "right" },
        { ...top, position: "top" },
        { ...left, position: "left" },
    ];
}

const bottomPlayer: SeatlessPlayer = {
    discards: bottomDiscards,
    drawnTile: bottomDrawn,
    hand: bottomHand,
    melds: laid(bottomMelds),
};

const rightPlayer: SeatlessPlayer = {
    discards: rightDiscards,
    drawnTile: undefined,
    hand: rightHand,
    melds: laid(rightMelds),
};

const topPlayer: SeatlessPlayer = {
    discards: topDiscards,
    drawnTile: undefined,
    hand: topHand,
    melds: laid(topMelds),
};

const leftPlayer: SeatlessPlayer = {
    discards: leftDiscards,
    drawnTile: undefined,
    hand: leftHand,
    melds: laid(leftMelds),
};

/** Twenty discards, the longest river a round lays: its third row runs on to eight, one of them sideways. */
const fullRiver: DiscardTile[] = [
    ...bottomDiscards,
    ...topDiscards.slice(0, 7),
    { face: "5s" },
    { face: "6s", riichi: true },
    { face: "7s" },
    { face: "8s" },
    { face: "9s" },
];

const thirteenFaces: HandTile[] = [...bottomHand, ...leftHand.slice(0, 6)];

function withRiver(player: SeatlessPlayer, hand: readonly HandTile[]): SeatlessPlayer {
    return { ...player, discards: fullRiver, hand, melds: [] };
}

/** The full river with its last tile the table's latest discard, which only one seat's river holds. */
const latestRiver: DiscardTile[] = latestAfter(fullRiver.length);

/** A river of `count` discards, its last the table's latest. */
function latestAfter(count: number): DiscardTile[] {
    return [...fullRiver.slice(0, count - 1), { face: "9s", last: true }];
}

/** Nine discards, the ninth the table's latest, laid sideways for riichi: a call's chip must lie off its row. */
const riichiLatestRiver: DiscardTile[] = [
    ...fullRiver.slice(0, 8),
    { face: "6s", last: true, riichi: true },
];

function riichiAfter(count: number): DiscardTile[] {
    return [
        ...fullRiver.slice(0, count - 1).map(({ face }) => ({ face })),
        { face: "6s", last: true, riichi: true },
    ];
}

/** Four melds for `seat`, one of each kind but a chi: a closed, an open and an added kan, then a pon. */
function fourMelds(seat: number): [MeldInput, MeldInput, MeldInput, MeldInput] {
    return [
        {
            calledTileId: null,
            callerSeat: seat,
            fromSeat: null,
            meldType: "closed_kan",
            tileIds: [0, 1, 2, 3],
        },
        {
            calledTileId: 39,
            callerSeat: seat,
            fromSeat: (seat + 1) % 4,
            meldType: "open_kan",
            tileIds: [36, 37, 38, 39],
        },
        {
            addedTileId: 75,
            calledTileId: 73,
            callerSeat: seat,
            fromSeat: (seat + 2) % 4,
            meldType: "added_kan",
            tileIds: [72, 73, 74, 75],
        },
        {
            calledTileId: 117,
            callerSeat: seat,
            fromSeat: (seat + 3) % 4,
            meldType: "pon",
            tileIds: [116, 117, 118],
        },
    ];
}

const THIRTEEN: readonly TileFace[] = [
    "1m",
    "2m",
    "3m",
    "5p",
    "6p",
    "7p",
    "2s",
    "3m",
    "4m",
    "5m",
    "7m",
    "8m",
    "9m",
];

/** A hand of `count` concealed tiles (`3n+1` for its melds), shown as faces or backs, with the drawn tile apart. */
function capacitySeat(
    count: number,
    {
        discards,
        drawn,
        melds,
        show,
    }: {
        readonly discards: readonly DiscardTile[];
        readonly drawn: boolean;
        readonly melds: readonly MeldInput[];
        readonly show: "face" | "back";
    },
): SeatlessPlayer {
    return {
        discards,
        drawnTile: drawn ? { face: "6z", show } : undefined,
        hand: THIRTEEN.slice(0, count).map((face) => ({ face, show })),
        melds: laid(melds),
    };
}

/** `count` melds for `seat`, every one a kan, an added kan first: the deepest lines a count can lay. */
function kanMelds(seat: number, count: number): MeldInput[] {
    const [closed, open, added] = fourMelds(seat);
    return [added, open, closed].slice(0, count);
}

/** A seat's legal mixed hand at its turn: `count` melds and the thirteen less three a meld, plus the drawn tile. */
function mixedSeat(seat: number, count: number): SeatlessPlayer {
    return capacitySeat(13 - 3 * count, {
        discards: fullRiver.slice(0, 10),
        drawn: true,
        melds: kanMelds(seat, count),
        show: "face",
    });
}

/** Each seat's meld count, bottom, right, top and left, in the three mixed stories. */
function mixedHands(counts: readonly [number, number, number, number]): BoardDisplayState {
    return {
        center: mockCenter,
        nameplates: riverPlates,
        players: fourSeats([
            mixedSeat(0, counts[0]),
            mixedSeat(1, counts[1]),
            mixedSeat(2, counts[2]),
            mixedSeat(3, counts[3]),
        ]),
    };
}

function worstSeat(seat: number, discards: readonly DiscardTile[] = fullRiver): SeatlessPlayer {
    return {
        discards,
        drawnTile: { face: "6z", show: "face" },
        hand: [{ face: "2s", show: "face" }],
        melds: laid(fourMelds(seat)),
    };
}

/** How many places on from the caller a feeder sits: the next seat is on its right, the one before on its left. */
const FROM_RIGHT = 1;
const FROM_ACROSS = 2;
const FROM_LEFT = 3;

/** A kan's kind and, for an open or added one, how many places on from the caller its feeder sits. */
type KanFeed = readonly ["closed_kan"] | readonly ["open_kan" | "added_kan", number];

/** A kan for `seat` of the four tiles from `first`, a closed one or fed from the seat its feed names. */
function feedKan(seat: number, feed: KanFeed, first: number): MeldInput {
    const tileIds = [first, first + 1, first + 2, first + 3];
    if (feed[0] === "closed_kan") {
        return {
            calledTileId: null,
            callerSeat: seat,
            fromSeat: null,
            meldType: "closed_kan",
            tileIds,
        };
    }
    const [meldType, offset] = feed;
    const base = {
        calledTileId: first + 1,
        callerSeat: seat,
        fromSeat: (seat + offset) % 4,
        tileIds,
    };
    return meldType === "added_kan"
        ? { ...base, addedTileId: first + 3, meldType }
        : { ...base, meldType };
}

/** The ids between one kan's first tile and the next's: a kind of tile apart, so each kan shows its own face. */
const KAN_IDS_APART = 36;

/** A kan per feed for `seat`, oldest first. */
function kansOf(seat: number, feeds: readonly KanFeed[]): MeldInput[] {
    return feeds.map((feed, index) => feedKan(seat, feed, KAN_IDS_APART * index));
}

/** Every kan kind a seat, whose open and added kans between A and B come from each feeder at every seat. */
const KANS_A_FEEDS: readonly KanFeed[] = [
    ["closed_kan"],
    ["open_kan", FROM_LEFT],
    ["open_kan", FROM_ACROSS],
    ["added_kan", FROM_RIGHT],
];

const KANS_B_FEEDS: readonly KanFeed[] = [
    ["closed_kan"],
    ["added_kan", FROM_LEFT],
    ["added_kan", FROM_ACROSS],
    ["open_kan", FROM_RIGHT],
];

/** Four open kans, one fed from every side. */
const KANS_C_FEEDS: readonly KanFeed[] = [
    ["open_kan", FROM_LEFT],
    ["open_kan", FROM_ACROSS],
    ["open_kan", FROM_RIGHT],
    ["open_kan", FROM_LEFT],
];

/**
 * Four kans a seat, one concealed tile and the drawn one beside a full river, with the worst case's long names and
 * five dora: `show` the opponents' hands, `latest` the seat whose river holds the latest discard, its `latestAt`th.
 */
function kanStory(
    feeds: readonly KanFeed[],
    {
        latest,
        latestAt = fullRiver.length,
        show,
    }: { readonly latest: number; readonly latestAt?: number; readonly show: "face" | "back" },
): BoardDisplayState {
    function seat(index: number): SeatlessPlayer {
        return capacitySeat(1, {
            discards: index === latest ? latestAfter(latestAt) : fullRiver,
            drawn: true,
            melds: kansOf(index, feeds),
            show: index === 0 ? "face" : show,
        });
    }
    return {
        center: {
            ...mockCenter,
            ...ALL_INDICATORS,
            tilesRemaining: 0,
            wallRunningOut: true,
        },
        nameplates: worstPlates,
        players: fourSeats([seat(0), seat(1), seat(2), seat(3)]),
    };
}

const FULL_RIVERS: BoardDisplayState = {
    center: { ...mockCenter, tilesRemaining: 2, wallRunningOut: true },
    nameplates: riverPlates,
    players: fourSeats([
        withRiver(bottomPlayer, thirteenFaces),
        withRiver(rightPlayer, thirteenFaces),
        withRiver(topPlayer, thirteenFaces),
        withRiver(leftPlayer, thirteenFaces),
    ]),
};

const EARLY_RIVERS: readonly (readonly TileFace[])[] = [
    ["6z", "1z", "9m", "2p"],
    ["4z", "9m", "1p", "3z", "8s"],
    ["1z", "9s", "2z", "1m"],
    ["3z", "9p", "5z", "1s"],
];

function earlySeat(index: number): SeatlessPlayer {
    const river = EARLY_RIVERS[index] ?? [];
    return capacitySeat(13, {
        discards: river.map((face, at) => ({
            face,
            last: index === 1 && at === river.length - 1,
        })),
        drawn: false,
        melds: [],
        show: index === 0 ? "face" : "back",
    });
}

function earlyRound(): BoardDisplayState {
    const names = ["Alice", "Bob", "Charlie", "Diana"];
    const table = {
        ...createInitialTableState(),
        currentPlayerSeat: 1,
        dealerSeat: 1,
        doraIndicators: [48],
        firstDealerSeat: 1,
        players: names.map((name, index) =>
            createInitialPlayerState({ isAiPlayer: false, name, score: 25_000, seat: index }),
        ),
        tilesRemaining: 53,
    };
    const display = tableStateToDisplayState(table, { bottomSeat: 0, reveal: "bottom" });
    if (display === null) {
        throw new Error("the early round needs four players");
    }
    return {
        ...display,
        players: fourSeats([earlySeat(0), earlySeat(1), earlySeat(2), earlySeat(3)]),
    };
}

export const BOARD_STATES: Readonly<Record<BoardStory, BoardDisplayState>> = {
    concealed_hands: {
        center: mockCenter,
        nameplates: riverPlates,
        players: fourSeats([
            capacitySeat(13, {
                discards: fullRiver.slice(0, 9),
                drawn: true,
                melds: [],
                show: "face",
            }),
            capacitySeat(13, {
                discards: fullRiver.slice(0, 9),
                drawn: false,
                melds: [],
                show: "back",
            }),
            capacitySeat(13, {
                discards: fullRiver.slice(0, 9),
                drawn: false,
                melds: [],
                show: "back",
            }),
            capacitySeat(13, {
                discards: riichiLatestRiver,
                drawn: false,
                melds: [],
                show: "back",
            }),
        ]),
    },
    early_round: earlyRound(),
    full_hands: {
        center: { ...mockCenter, tilesRemaining: 0, wallRunningOut: true },
        nameplates: riverPlates,
        players: fourSeats([
            capacitySeat(13, { discards: fullRiver, drawn: true, melds: [], show: "face" }),
            capacitySeat(13, { discards: fullRiver, drawn: true, melds: [], show: "face" }),
            capacitySeat(13, { discards: fullRiver, drawn: true, melds: [], show: "face" }),
            capacitySeat(13, { discards: latestRiver, drawn: true, melds: [], show: "face" }),
        ]),
    },
    full_rivers: FULL_RIVERS,
    kans_a: kanStory(KANS_A_FEEDS, { latest: 2, latestAt: 14, show: "back" }),
    kans_b: kanStory(KANS_B_FEEDS, { latest: 1, show: "face" }),
    kans_c: kanStory(KANS_C_FEEDS, { latest: 3, show: "back" }),
    mixed_hands_a: mixedHands([1, 3, 2, 1]),
    mixed_hands_b: mixedHands([2, 2, 1, 3]),
    mixed_hands_c: mixedHands([3, 1, 3, 2]),
    riichi_latest: {
        center: mockCenter,
        nameplates: riverPlates,
        players: fourSeats([
            { ...bottomPlayer, discards: riichiLatestRiver, hand: thirteenFaces, melds: [] },
            { ...rightPlayer, discards: fullRiver.slice(0, 9), hand: thirteenFaces, melds: [] },
            { ...topPlayer, discards: fullRiver.slice(0, 9), hand: thirteenFaces, melds: [] },
            { ...leftPlayer, discards: fullRiver.slice(0, 9), hand: thirteenFaces, melds: [] },
        ]),
    },
    riichi_rows: {
        center: mockCenter,
        nameplates: riverPlates,
        players: fourSeats([
            { ...bottomPlayer, discards: riichiAfter(6), hand: thirteenFaces, melds: [] },
            { ...rightPlayer, discards: riichiAfter(9), hand: thirteenFaces, melds: [] },
            { ...topPlayer, discards: riichiAfter(14), hand: thirteenFaces, melds: [] },
            { ...leftPlayer, discards: riichiAfter(15), hand: thirteenFaces, melds: [] },
        ]),
    },
    stickers: FULL_RIVERS,
    worst: {
        center: {
            ...mockCenter,
            ...ALL_INDICATORS,
            riichiSticks: 4,
            tilesRemaining: 0,
            wallRunningOut: true,
        },
        nameplates: worstPlates,
        players: fourSeats([worstSeat(0), worstSeat(1), worstSeat(2), worstSeat(3, latestRiver)]),
    },
};
