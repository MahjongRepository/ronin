import { type CharacterName } from "@ronin/shared/characters";

import {
    type DiscardTile,
    type HandTile,
    type MeldTile,
    type SeatTurn,
    type TileFace,
} from "@/entities/tile";

const SEAT_POSITIONS = ["bottom", "right", "top", "left"] as const;

type SeatPosition = (typeof SEAT_POSITIONS)[number];

const SEAT_TURNS: Readonly<Record<SeatPosition, SeatTurn>> = {
    bottom: 0,
    left: 90,
    right: 270,
    top: 180,
};

interface BoardCenterInfo {
    readonly roundDisplay: string;
    readonly honbaSticks: number;
    readonly riichiSticks: number;
    readonly tilesRemaining: number;
    readonly wallRunningOut: boolean;
    readonly doraIndicators: readonly TileFace[];
    readonly doraKinds: readonly TileFace[];
}

/**
 * A seat's nameplate: who plays it, its seat wind and score, and its states. `scoreDiffs` gives, by board position, how
 * far this seat's score is from that seat's, signed (`+1000`, `-3000`, `0`): what the plate shows while that seat's
 * plate is hovered; its own position's is empty.
 */
interface BoardNameplate {
    readonly position: SeatPosition;
    readonly name: string;
    /** The seat wind's letter (`E`) and name (`East`). */
    readonly wind: string;
    readonly windName: string;
    readonly score: string;
    readonly scoreDiffs: Readonly<Record<SeatPosition, string>>;
    readonly isDealer: boolean;
    /** Whose turn it is, while a round plays. */
    readonly isCurrent: boolean;
    /** The seat declared riichi and its stick is down. */
    readonly isRiichi: boolean;
    /**
     * Why the seat's player is away, an AI holding the seat while they are out (left, or never came); null while they
     * play it, and for an AI player seated as one.
     */
    readonly away: string | null;
}

/** A call a seat makes aloud, which the board shows by its seat for a moment. */
type CalloutKind = "ron" | "tsumo" | "pon" | "chi" | "kan" | "nuki" | "riichi" | "kyuushu";

interface BoardCalloutWord {
    readonly label: string;
    readonly position: SeatPosition;
}

/** A call shown on the board: its kind, its word and the position of the seat that made it. */
type BoardCallout = BoardCalloutWord &
    (
        | { readonly kind: Exclude<CalloutKind, "riichi"> }
        | { readonly kind: "riichi"; readonly riverIndex: number }
    );

/**
 * The calls a board shows at once, made by one move: the key that tells this showing from the next, so a new one plays
 * its animation afresh while a redraw of the same one does not, and whether the board reads the showing out (a
 * replay's jump shows its calls silently).
 */
interface BoardCallouts {
    readonly key: string | object;
    readonly items: readonly BoardCallout[];
    readonly announced: boolean;
}

/**
 * A sticker shown by its sender's plate: the key that tells this showing from the sender's next, its kaomoji, its
 * spoken label, how far into its showing it is first drawn, the position of the seat that sent it and the character
 * whose set it is from.
 */
interface BoardSticker {
    readonly key: string;
    readonly face: string;
    readonly label: string;
    readonly lateMs: number;
    readonly position: SeatPosition;
    readonly character: CharacterName;
}

/**
 * An opponent's plate's sticker control, which hides its stickers for the game: the seat, its position, whether hidden,
 * and whether the player opened it from the plate.
 */
interface BoardStickerMute {
    readonly seat: number;
    readonly position: SeatPosition;
    readonly muted: boolean;
    readonly open: boolean;
}

/** The stickers a board shows at once, at most one a seat. */
type BoardStickers = readonly BoardSticker[];

/**
 * A tile kind and how many of its copies are not yet seen; for the live viewer's own waits, whether the server scores
 * an ordinary ron on it no yaku.
 */
interface TileLeft {
    readonly face: TileFace;
    readonly lacksYaku?: boolean;
    readonly left: number;
}

interface BoardWaits {
    readonly isFuriten: boolean;
    readonly position: SeatPosition;
    readonly tiles: readonly TileLeft[];
}

interface TileCounts {
    readonly heading?: string;
    readonly isFuriten: boolean;
    readonly tiles: readonly TileLeft[];
}

/** Where a seat's set-aside Norths lie: at its melds' far end, or in a rack by its plate. */
type NorthsPlace = "corner" | "plate";

type NorthTile = Pick<DiscardTile, "face" | "tileId">;

interface BoardPlayerDisplay {
    readonly position: SeatPosition;
    readonly hand: readonly HandTile[];
    readonly drawnTile?: HandTile;
    /** Each meld laid out, oldest first. */
    readonly melds: readonly (readonly MeldTile[])[];
    /** The meld an open chankan offer names, by its index in `melds`: an action source, never marked. */
    readonly sourceMeld?: number;
    readonly discards: readonly DiscardTile[];
    readonly norths?: readonly NorthTile[];
}

interface BoardDisplayState {
    readonly sourceNorth?: number;
    readonly motionContext?: string;
    readonly motionRound?: number;
    readonly players: readonly BoardPlayerDisplay[];
    readonly center: BoardCenterInfo;
    /** Each seat's nameplate, by board position like `players`. */
    readonly nameplates: readonly BoardNameplate[];
    /** The kinds a shown seat waits on, tinted in every river and meld; a replay's hint, empty or absent elsewhere. */
    readonly ronpaiKinds?: readonly TileFace[];
}

/**
 * How the board moves to the state shown: one step of play (`step`), one of an observed game, which also holds an
 * opponent's face-up draw (`observe`), a replay's move (`replay`) or no motion (`reset`).
 */
interface BoardMotionCue {
    readonly sequence: number;
    readonly mode: "step" | "observe" | "replay" | "reset";
}

interface BoardMotionPreview {
    readonly id: number | null;
    readonly outcome: "adopted" | "replaced" | "none";
}

/**
 * How a board is seen: which seat sits at the bottom, whoever deals, and whose known tiles show face up. A replay
 * may show every hand it knows (`all`); a seat sees only its own (`bottom`). Concealed tiles are backs either way.
 */
interface BoardPerspective {
    readonly bottomSeat: number;
    readonly reveal: "all" | "bottom";
}

export { SEAT_POSITIONS, SEAT_TURNS };
export type {
    BoardCallout,
    BoardCallouts,
    BoardCenterInfo,
    CalloutKind,
    NorthTile,
    NorthsPlace,
    BoardPerspective,
    BoardDisplayState,
    BoardMotionCue,
    BoardMotionPreview,
    BoardNameplate,
    BoardPlayerDisplay,
    BoardSticker,
    BoardStickerMute,
    BoardStickers,
    BoardWaits,
    SeatPosition,
    TileCounts,
};
