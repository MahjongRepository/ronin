import { type CharacterId } from "@ronin/shared/characters";

import { type MeldInput } from "@/entities/tile";
import { type GameMode } from "@/shared/game-mode";
import {
    type AbortiveDrawType,
    type CallPromptEvent,
    type DiscardEvent,
    type DoraRevealedEvent,
    type DrawEvent,
    type DrawNoticeEvent,
    type GameEndEvent,
    type GameOptions,
    type GameReconnectedEvent,
    type GameStartedEvent,
    type GameType,
    type HandLimit,
    type MeldEvent,
    type NukiEvent,
    type PaoAssignedEvent,
    type PaoLiability,
    type RiichiDeclaredEvent,
    type RoundEndEvent,
    type RoundStartedEvent,
    type RuleChanges,
    type SeatControlLine,
    type SeatControlReason,
} from "@/shared/protocol";

export interface DiscardRecord {
    readonly tileId: number;
    readonly isTsumogiri: boolean;
    readonly isRiichi: boolean;
    readonly claimed?: boolean;
}

/** A meld on the table; an added kan always names the tile added from hand to raise its pon. */
export type MeldRecord = MeldInput;

/**
 * A seat as this view knows it. Its closed hand is `tiles`, the tile ids the source showed it, plus
 * `concealedCount` tiles it holds face down: a live seat sees only its own tiles, so every other hand is a count,
 * which another seat's draw notice raises as the draw happens. A replay shows every hand, so its counts stay 0.
 */
export interface PlayerState {
    readonly seat: number;
    readonly name: string;
    readonly isAiPlayer: boolean;
    /** Whose voice calls the seat's calls: the seat's player's character as the game start or reconnect snapshot names it. */
    readonly character: CharacterId;
    /**
     * Why an AI player holds the seat for its human, as the seat control lines, the live seat control messages and the
     * reconnect snapshot say; null while its own player does. Such a seat is never `isAiPlayer`.
     */
    readonly aiStandIn: SeatControlReason | null;
    readonly score: number;
    readonly tiles: readonly number[];
    readonly concealedCount: number;
    readonly drawnTileId: number | null;
    /** One of the face-down tiles is the seat's draw a notice announced, apart from the rest until its discard or call. */
    readonly drawnConcealed: boolean;
    readonly discards: readonly DiscardRecord[];
    readonly melds: readonly MeldRecord[];
    readonly norths: readonly number[];
    readonly isRiichi: boolean;
    readonly hasMissedWin: boolean;
    readonly passedKinds: readonly number[];
}

/** A yaku of a winning hand: its id, its han, and how many yakuman the server scored it as (0 for an ordinary yaku). */
export interface YakuResult {
    readonly yakuId: number;
    readonly han: number;
    readonly yakumanCount: number;
}

/** A winning hand's value as the server scored it. */
export interface HandValue {
    readonly han: number;
    readonly fu: number;
    /** The hand's value without honba or riichi sticks, which pao does not change: the ron payment, or every tsumo payment together. */
    readonly points: number;
    /** Every yaku with its han, the dora, red-five and ura dora entries among them, in the server's order. */
    readonly yaku: readonly YakuResult[];
    /** The limit the server paid the hand at. */
    readonly limit: HandLimit;
    /** How many yakuman a yakuman or kazoe yakuman limit counts; null below them. */
    readonly yakumanCount: number | null;
}

/** One winner's page of a round's result: its hand, its value and its own payments. */
export interface WinnerResult {
    readonly seat: number;
    readonly closedTiles: readonly number[];
    readonly melds: readonly MeldRecord[];
    readonly winningTile: number;
    readonly handResult: HandValue;
    /** The han of each kind of dora, out of `handResult.yaku`. */
    readonly doraHan: {
        readonly dora: number;
        readonly aka: number;
        readonly ura: number;
        readonly north: number;
    };
    /** This winner's ura dora indicators: none unless it won in riichi. */
    readonly uraDoraIndicators: readonly number[];
    /**
     * This winner's own payments, a part of the result's aggregate `scoreChanges` for a double ron. They describe the
     * payment only: the table settles from the aggregate, once.
     */
    readonly scoreChanges: Readonly<Record<string, number>>;
    /** The honba bonus this winner collected, in points, as the server paid it. */
    readonly honbaBonus: number;
    readonly riichiSticksCollected: number;
    /** What the riichi sticks this winner collected paid it, in points, at the game's stick value. */
    readonly riichiBonus: number;
    /** The seat liable for this winner's pao yakuman and what it pays, as the server settled it; null without one. */
    readonly pao: PaoLiability | null;
}

export type DrawKind = "exhaustive" | "nagashi_mangan" | AbortiveDrawType;

/** A hand a drawn round shows: a tenpai hand at an exhaustive draw, or a hand an abortive draw shows. */
export interface ShownHandResult {
    readonly seat: number;
    readonly closedTiles: readonly number[];
    readonly melds: readonly MeldRecord[];
}

/** A drawn round's result: its kind and the seats it names. Seat lists are empty where the kind names none. */
export interface DrawResult {
    readonly kind: DrawKind;
    readonly tenpaiSeats: readonly number[];
    readonly notenSeats: readonly number[];
    readonly shownHands: readonly ShownHandResult[];
    /** The seats whose discards made a nagashi mangan. */
    readonly nagashiSeats: readonly number[];
    /** The seat that declared kyuushu kyuuhai, or null. */
    readonly declarerSeat: number | null;
    /** The seats that declared the triple ron, in caller order. */
    readonly ronSeats: readonly number[];
}

export interface RoundEndResult {
    readonly resultType: RoundEndEvent["resultType"];
    /** One per winner, in the server's order; empty for a draw. */
    readonly winners: readonly WinnerResult[];
    /** The discarder (or robbed kan's declarer) of a ron, or null. */
    readonly loserSeat: number | null;
    /** The seats that also declared ron on the tile and lost it to head bump, in caller order. */
    readonly headBumpedSeats: readonly number[];
    /** Whether the ron robbed the loser's kan (chankan) rather than taking a discard. */
    readonly kanRobbed: boolean;
    readonly nukiRobbed: boolean;
    /** The aggregate payments, which the table settles once. */
    readonly scoreChanges: Readonly<Record<string, number>>;
    /** The wire's `scores`: after riichi deposits, before this round's payments. */
    readonly scoresBeforePayment: Readonly<Record<string, number>>;
    readonly riichiSticksBeforePayment: number;
    /** The round's dealer and its revealed dora indicators, as the round end names them. */
    readonly dealerSeat: number;
    readonly doraIndicators: readonly number[];
    readonly draw: DrawResult | null;
}

/** One page of a round's result: a winner's, or the draw's. A double ron has a page per winner. */
export type RoundEndPage =
    | { readonly kind: "win"; readonly winner: WinnerResult }
    | { readonly kind: "draw"; readonly draw: DrawResult };

export interface GameEndResult {
    readonly winnerSeat: number;
    readonly standings: readonly {
        readonly seat: number;
        /** The place from 1, which tied seats share where the rules split ties; a replay without it ranks by order. */
        readonly place: number;
        readonly score: number;
        /** The uma/oka-adjusted result in thousands of points, unrounded to its tenth: 52.3. */
        readonly finalScore: number;
    }[];
}

export type GamePhase = "pre_game" | "in_round" | "round_ended" | "game_ended";

export interface TableState {
    readonly gameId: string;
    readonly mode: GameMode;
    /** The game's length (east-only or hanchan) from its start; null when the table began at a reconnect's snapshot. */
    readonly gameType: GameType | null;
    readonly players: readonly PlayerState[];
    /** The game's first dealer (East 1's), from its start or a reconnect's snapshot. */
    readonly firstDealerSeat: number;
    readonly dealerSeat: number;
    readonly roundWind: number;
    /** The round's number within its wind, from 1 ("East 1"), as the server names it. */
    readonly roundInWind: number;
    /** The server's deal number: every deal of the game counted from 0, a hand's pending result keeping its hand's. */
    readonly roundNumber: number;
    readonly honbaSticks: number;
    readonly riichiSticks: number;
    /**
     * What each riichi stick a winner collects pays it, the game's `riichi_stick_value` from its start or a reconnect's
     * snapshot; null before either. It is not the riichi cost: the game's settings may set them apart.
     */
    readonly riichiStickValue: number | null;
    readonly hasAkadora: boolean;
    /** What the game's rules change from Ronin's own; null in a game older than Ronin's rulesets. */
    readonly ruleChanges: RuleChanges | null;
    /** The game's options, from its start or a reconnect's snapshot; null where neither names them, as in a replay. */
    readonly options: GameOptions | null;
    readonly doraIndicators: readonly number[];
    readonly currentPlayerSeat: number;
    readonly tilesRemaining: number;
    readonly wall: readonly number[] | null;
    readonly wallHash: string | null;
    readonly wallSalt: string | null;
    /**
     * The seat whose discard is the table's latest while it still lies in its river: set by a discard, cleared by a
     * call that claims it (chi, pon, open kan) and by a new deal, kept through a draw and a kan from the hand; a
     * reconnect takes it from the snapshot's `ld`, which the server leaves out when there is none or a call claimed it.
     */
    readonly lastDiscardSeat: number | null;
    readonly tileOpenToRon: number | null;
    readonly phase: GamePhase;
    /** The ended round's result, kept through the game end that follows the last round's, until a new deal. */
    readonly roundEndResult: RoundEndResult | null;
    /**
     * The seats whose closed hands the ended round's result showed (its winners', a draw's tenpai hands), which every
     * perspective shows face up until a new deal.
     */
    readonly revealedSeats: readonly number[];
    readonly gameEndResult: GameEndResult | null;
    /**
     * Whether the table follows the server: false from a live client's loss of step (`LostStepEvent`) until a snapshot
     * rebuilds it.
     */
    readonly inStep: boolean;
}

export type ReplayEvent =
    | GameStartedEvent
    | RoundStartedEvent
    | DrawEvent
    | DiscardEvent
    | MeldEvent
    | NukiEvent
    | RiichiDeclaredEvent
    | DoraRevealedEvent
    | PaoAssignedEvent
    | RoundEndEvent
    | GameEndEvent;

/**
 * A live client lost step with the server: it drops the messages that follow until a snapshot, so the table it holds
 * may miss what they carried, and the result it kept is no longer known to be the round's latest, so it goes. No
 * message carries it as such.
 */
export interface LostStepEvent {
    readonly type: "lost_step";
}

/**
 * Everything that changes the table: the events a replay stores, the seat control lines (a replay's, or the live
 * session's messages, parsed alike), the reconnect snapshot that rebuilds the table, a live seat's notice of another
 * seat's draw, the prompt that names the tile open to ron, and a live client's loss of step.
 */
export type TableEvent =
    | ReplayEvent
    | CallPromptEvent
    | DrawNoticeEvent
    | LostStepEvent
    | SeatControlLine
    | GameReconnectedEvent;
