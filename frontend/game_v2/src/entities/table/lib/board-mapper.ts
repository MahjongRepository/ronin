import { roundName } from "@/entities/table/lib/round-name";
import { atPosition, seatPosition } from "@/entities/table/lib/seat-position";
import { windLetter, windName } from "@/entities/table/lib/wind-name";
import {
    type BoardDisplayState,
    type BoardNameplate,
    type BoardPerspective,
    type BoardPlayerDisplay,
    SEAT_POSITIONS,
    type SeatPosition,
} from "@/entities/table/model/board-types";
import { type PlayerState, type TableState } from "@/entities/table/model/types";
import {
    type DiscardTile,
    type HandTile,
    doraFaces,
    meldTiles,
    tile136toString,
} from "@/entities/tile";
import { t } from "@/shared/i18n";
import { SEAT_CONTROL_REASON, seatDistance } from "@/shared/protocol";

const WALL_RUNNING_OUT_AT = 10;

const CONCEALED_TILE: HandTile = { show: "concealed" };

function formatScore(score: number): string {
    return String(score);
}

function toHandTile(tileId: number, show: "face" | "back", hasAkadora: boolean): HandTile {
    return { face: tile136toString(tileId, hasAkadora), show, tileId };
}

/**
 * The hand row, sorted whatever order the table holds its tiles in (a draw's arrival, a result's reveal), and the
 * drawn tile apart from it: the first copy of its id, or the face-down draw a notice announced.
 */
function buildHandTiles(
    player: PlayerState,
    show: "face" | "back",
    hasAkadora: boolean,
): { baseTiles: HandTile[]; drawnTile: HandTile | undefined } {
    const { drawnTileId } = player;
    const drawnIndex = drawnTileId === null ? -1 : player.tiles.indexOf(drawnTileId);
    const known = player.tiles
        .filter((_tileId, index) => index !== drawnIndex)
        .toSorted((first, second) => first - second)
        .map((tileId) => toHandTile(tileId, show, hasAkadora));
    const concealedDrawn = drawnIndex === -1 && player.drawnConcealed && player.concealedCount > 0;
    const concealed = Array.from(
        { length: player.concealedCount - (concealedDrawn ? 1 : 0) },
        () => CONCEALED_TILE,
    );
    const knownDrawn =
        drawnTileId === null || drawnIndex === -1
            ? undefined
            : toHandTile(drawnTileId, show, hasAkadora);
    return {
        baseTiles: [...known, ...concealed],
        drawnTile: concealedDrawn ? CONCEALED_TILE : knownDrawn,
    };
}

/**
 * The river's sideways tile: the riichi declaration's discard, or when another seat called it, the declarer's first
 * discard after it that stayed in the river.
 */
function sidewaysDiscardIndex(discards: PlayerState["discards"]): number {
    const declared = discards.findIndex((discard) => discard.isRiichi);
    if (declared === -1) {
        return -1;
    }
    return discards.findIndex((discard, index) => index >= declared && discard.claimed !== true);
}

/**
 * The river as it lies: a tile another seat claimed has left it for the meld that took it. Its riichi tile lies
 * sideways and, when the table's latest discard is this seat's (`marksLatest`), that tile is marked.
 */
export function buildDiscardTiles(
    discards: PlayerState["discards"],
    marksLatest: boolean,
    hasAkadora = true,
): DiscardTile[] {
    const sideways = sidewaysDiscardIndex(discards);
    const last = marksLatest ? discards.length - 1 : -1;
    return discards.flatMap((d, index) =>
        d.claimed === true
            ? []
            : [
                  {
                      face: tile136toString(d.tileId, hasAkadora),
                      last: index === last,
                      riichi: index === sideways,
                      tileId: d.tileId,
                      tsumogiri: d.isTsumogiri,
                  },
              ],
    );
}

function isFaceUp(
    { revealedSeats }: Pick<TableState, "revealedSeats">,
    seat: number,
    { bottomSeat, reveal }: BoardPerspective,
): boolean {
    return reveal === "all" || seat === bottomSeat || revealedSeats.includes(seat);
}

interface SeatedPlayer {
    readonly player: PlayerState;
    readonly position: SeatPosition;
}

function mapPlayerDisplay(
    { player, position }: SeatedPlayer,
    { perspective, state }: { perspective: BoardPerspective; state: TableState },
): BoardPlayerDisplay {
    const show = isFaceUp(state, player.seat, perspective) ? "face" : "back";
    const { baseTiles, drawnTile } = buildHandTiles(player, show, state.hasAkadora);

    return {
        discards: buildDiscardTiles(
            player.discards,
            player.seat === state.lastDiscardSeat,
            state.hasAkadora,
        ),
        drawnTile,
        hand: baseTiles,
        melds: player.melds.map((meld) => meldTiles(meld, state.hasAkadora, state)),
        norths: state.mode.setsNorthsAside
            ? player.norths.map((tileId) => ({
                  face: tile136toString(tileId, state.hasAkadora),
                  tileId,
              }))
            : undefined,
        position,
    };
}

/** How far `score` is from `from`, signed: `+1000`, `-3000`, or `0`. */
function formatScoreDiff(score: number, from: number): string {
    const diff = score - from;
    return diff > 0 ? `+${formatScore(diff)}` : formatScore(diff);
}

/**
 * Why the seat's human is away while an AI holds it for them, as the seat control lines and session messages say; an
 * AI player seated as one is not away.
 */
function awayWords(player: PlayerState): string | null {
    if (player.aiStandIn === SEAT_CONTROL_REASON.LEFT) {
        return t("game.seat.ai_left");
    }
    if (player.aiStandIn === SEAT_CONTROL_REASON.ABSENT) {
        return t("game.seat.ai_absent");
    }
    return null;
}

function mapNameplate(
    { player, position }: SeatedPlayer,
    seated: readonly SeatedPlayer[],
    state: TableState,
): BoardNameplate {
    function diffFrom(side: SeatPosition): string {
        const other = atPosition(seated, side);
        return other === undefined || side === position
            ? ""
            : formatScoreDiff(player.score, other.player.score);
    }
    const wind = seatDistance(state.dealerSeat, player.seat, state.mode);
    return {
        away: awayWords(player),
        isCurrent: state.phase === "in_round" && player.seat === state.currentPlayerSeat,
        isDealer: player.seat === state.dealerSeat,
        isRiichi: player.isRiichi,
        name: player.name,
        position,
        score: formatScore(player.score),
        scoreDiffs: {
            bottom: diffFrom("bottom"),
            left: diffFrom("left"),
            right: diffFrom("right"),
            top: diffFrom("top"),
        },
        wind: windLetter(wind),
        windName: windName(wind),
    };
}

function seatedPlayers(state: TableState, bottomSeat: number): readonly SeatedPlayer[] {
    return state.players
        .map((player) => ({ player, position: seatPosition(state, bottomSeat, player.seat) }))
        .toSorted(
            (first, second) =>
                SEAT_POSITIONS.indexOf(first.position) - SEAT_POSITIONS.indexOf(second.position),
        );
}

function tableStateToDisplayState(
    state: TableState,
    perspective: BoardPerspective,
): BoardDisplayState | null {
    if (state.players.length !== state.mode.seatCount) {
        return null;
    }

    const seated = seatedPlayers(state, perspective.bottomSeat);
    const doraIndicators = state.doraIndicators.map((id) => tile136toString(id, state.hasAkadora));
    return {
        center: {
            doraIndicators,
            doraKinds: doraFaces(doraIndicators, state.mode),
            honbaSticks: state.honbaSticks,
            riichiSticks: state.riichiSticks,
            roundDisplay: roundName(state.roundWind, state.roundInWind),
            tilesRemaining: state.tilesRemaining,
            wallRunningOut: state.tilesRemaining <= WALL_RUNNING_OUT_AT,
        },
        motionContext: JSON.stringify([state.gameId, perspective.bottomSeat, perspective.reveal]),
        motionRound: state.roundNumber,
        nameplates: seated.map((player) => mapNameplate(player, seated, state)),
        players: seated.map((player) => mapPlayerDisplay(player, { perspective, state })),
    };
}

export { isFaceUp, tableStateToDisplayState };
