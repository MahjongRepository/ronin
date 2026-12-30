import { type StepEvent } from "@/entities/replay/model/action-steps";
import {
    type NavigationIndex,
    callsAt,
    stopAt,
    tableAt,
} from "@/entities/replay/model/navigation-index";
import { type ShownReplayCall } from "@/entities/replay/model/replay-calls";
import {
    type ReplayCursor,
    cursorRound,
    firstCursor,
    lastCursor,
    nextCursor,
    nextRoundCursor,
    nextTurnCursor,
    prevCursor,
    prevRoundCursor,
    prevTurnCursor,
    roundPosition,
    roundStartCursor,
} from "@/entities/replay/model/replay-cursor";
import { resultPresentationAt } from "@/entities/replay/model/replay-result";
import { wallCode } from "@/entities/replay/model/wall-code";
import {
    SHOWN_WALL_SECTIONS,
    type ShownWallSection,
    type WallDraw,
    type WallRound,
    type WallTile,
    drawsWithPossibleOnesAfterTheEnd,
    replacementsFromLiveWall,
    unsettledDraw,
    wallProgress,
} from "@/entities/replay/model/wall-progress";
import {
    type BoardCallouts,
    type BoardDisplayState,
    type BoardMotionCue,
    type BoardPerspective,
    type BoardPlayerDisplay,
    type BoardStickers,
    type BoardWaits,
    type Call,
    type GameRulesDisplay,
    type PanelFade,
    type PlayerState,
    type ReplayLineError,
    type SeatSticker,
    type TablePanel,
    type TableState,
    type TileCounts,
    boardCallouts,
    boardStickers,
    copiesLeft,
    formatRoundName,
    gameRulesDisplay,
    handAfterDiscard,
    isFaceUp,
    isFuriten,
    isWinCall,
    panelFade,
    replaySeatingPanel,
    roundResultSummary,
    seatPosition,
    seenTiles,
    settledWaits,
    tablePanel,
    tableStateToDisplayState,
    tableUnpaidUnderResult,
} from "@/entities/table";
import {
    type HandTile,
    type TileFace,
    acceptedKinds,
    countKinds,
    kindFace,
    spokenTileName,
    tile136toString,
} from "@/entities/tile";
import { t } from "@/shared/i18n";
import { assertNever } from "@/shared/lib";
import { tileType } from "@/shared/protocol";

/** A replay that is not the whole game: a short label, the shortest that a phone's narrow status holds, and why. */
export interface ReplayIncompleteness {
    readonly label: string;
    readonly compactLabel: string;
    readonly detail: string;
}

/**
 * A replay as its page reads it: its tables with the calls each state shows (index by index), its navigation, where
 * it broke off, and the table its seating shows.
 */
export interface ReplaySource {
    readonly events: readonly StepEvent[];
    readonly tables: readonly TableState[];
    /**
     * The table as the game started, seated before its first deal, each seat at the score its first deal starts it
     * on (the game's start names none): the seating the page opens on.
     */
    readonly startTable: TableState;
    readonly calls: readonly (readonly Call[])[];
    readonly navigation: NavigationIndex;
    readonly damage: ReplayLineError | null;
}

/** Where each move goes from the cursor, the turns being the bottom seat's: null where it cannot move. */
export interface ReplayMoves {
    readonly first: ReplayCursor | null;
    readonly prevRound: ReplayCursor | null;
    readonly prevTurn: ReplayCursor | null;
    readonly prev: ReplayCursor | null;
    readonly next: ReplayCursor | null;
    readonly nextTurn: ReplayCursor | null;
    readonly nextRound: ReplayCursor | null;
    readonly last: ReplayCursor | null;
}

/** A round of the round list: its name, its result in a line, and its deal to jump to. */
export interface ReplayRoundRow {
    readonly name: string;
    readonly summary: string;
    readonly current: boolean;
    readonly start: ReplayCursor;
}

/** What a replay page shows at a cursor: the board and the panel over it, where it stands and where it can go. */
export interface ReplayDisplay {
    readonly panelFade: PanelFade;
    readonly motion: BoardMotionCue;
    /** The stop's board, or the table as the game started under its seating. */
    readonly board: BoardDisplayState | null;
    /** The panel over the board: the seating, a round's result at the cursor's page, the game's end; else null. */
    readonly overlay: TablePanel | null;
    /** The calls the stop's own move made, by their seats from the perspective's; null for a move that made none. */
    readonly callouts: BoardCallouts | null;
    /** The stickers an observed game's seats sent, shown by their senders' plates on the page's own clock. */
    readonly stickers: BoardStickers;
    readonly waits: readonly BoardWaits[];
    readonly tileCounts: TileCounts | null;
    readonly roundName: string;
    readonly step: { readonly index: number; readonly count: number };
    readonly moves: ReplayMoves;
    readonly rounds: readonly ReplayRoundRow[];
    /** Why the replay is not the whole game, shown on every stop; null for a whole game read in full. */
    readonly incomplete: ReplayIncompleteness | null;
    /** Said over the board at the last stop of a replay that is not the whole game, never of a stream live or gone. */
    readonly endNotice: string | null;
    /** An observed game still live, or gone from the server before its end; null for a recording read whole. */
    readonly stream: ReplayStreamState | null;
    /** Whether the tools offer the game's log for AI review: a saved game's replay read whole. */
    readonly offersAiReview: boolean;
    readonly wall: RevealedWall | null;
}

export interface RevealedWall {
    readonly rules: GameRulesDisplay | null;
    readonly code: string;
    readonly hash: string;
    readonly salt: string;
    readonly sections: readonly RevealedWallSection[];
}

export interface RevealedWallSection {
    readonly section: ShownWallSection;
    readonly tiles: readonly RevealedWallTile[];
}

export interface RevealedWallTile {
    readonly face: TileFace;
    readonly title: string;
    readonly shade:
        | "none"
        | "gone"
        | "gone_to_viewed_seat"
        | "coming_to_viewed_seat"
        | "unrevealed";
}

/** How an observed game's stream stands while it still matters to the page: live, or gone before its end. */
export type ReplayStreamState = "live" | "gone";

function streamState(observe: ReplayPlace["observe"]): ReplayStreamState | null {
    if (observe === null || observe.ended) {
        return null;
    }
    return observe.gone ? "gone" : "live";
}

/**
 * Why a replay is not the whole game: an observed game still live or gone from the server, a line it stopped at, or a
 * recording that ends before the game does.
 */
function incompleteness(
    source: ReplaySource,
    stream: ReplayStreamState | null,
): ReplayIncompleteness | null {
    if (stream === "live") {
        return null;
    }
    if (stream === "gone") {
        const label = t("replay.observe.gone");
        return { compactLabel: label, detail: t("replay.observe.gone_detail"), label };
    }
    if (source.damage !== null) {
        return {
            compactLabel: t("replay.incomplete.damaged_compact"),
            detail: t("replay.incomplete.damaged_detail", { record: source.damage.lineNumber }),
            label: t("replay.incomplete.damaged"),
        };
    }
    if (source.navigation.complete) {
        return null;
    }
    return {
        compactLabel: t("replay.incomplete.label_compact"),
        detail: t("replay.incomplete.detail"),
        label: t("replay.incomplete.label"),
    };
}

function endNotice(
    source: ReplaySource,
    cursor: ReplayCursor,
    stream: ReplayStreamState | null,
): string | null {
    const atLast = cursor.stop === source.navigation.stops.length - 1;
    if (stream !== null || !atLast || incompleteness(source, stream) === null) {
        return null;
    }
    return source.damage === null
        ? t("replay.incomplete.ends_here")
        : t("replay.incomplete.damaged_stops_here", { record: source.damage.lineNumber });
}

/** Where each move goes from the cursor, the turns being `bottomSeat`'s. */
export function replayMoves(
    nav: NavigationIndex,
    cursor: ReplayCursor,
    bottomSeat: number,
): ReplayMoves {
    const atFirst = cursor.stop === 0 && cursor.page === 0;
    const last = lastCursor(nav);
    const atLast = last !== null && last.stop === cursor.stop && last.page === cursor.page;
    return {
        first: atFirst ? null : firstCursor(nav),
        last: atLast ? null : last,
        next: nextCursor(nav, cursor),
        nextRound: nextRoundCursor(nav, cursor),
        nextTurn: nextTurnCursor(nav, cursor, bottomSeat),
        prev: prevCursor(nav, cursor),
        prevRound: prevRoundCursor(nav, cursor),
        prevTurn: prevTurnCursor(nav, cursor, bottomSeat),
    };
}

function roundRows(nav: NavigationIndex, current: number): ReplayRoundRow[] {
    return nav.rounds.flatMap((round, index) => {
        const start = roundStartCursor(nav, index);
        return start === null
            ? []
            : [
                  {
                      current: index === current,
                      name: formatRoundName(round.wind, round.roundInWind, round.honba),
                      start,
                      summary: roundResultSummary(round.result, round.endTable.players),
                  },
              ];
    });
}

/** The calls shown over the stop's panel: none over a win's result shown at once, which tells the win itself. */
function calloutsOver(
    overlay: TablePanel | null,
    callouts: BoardCallouts | null,
): BoardCallouts | null {
    const win = callouts?.items.some(isWinCall) ?? false;
    return overlay?.kind === "result" && overlay.presentation === "settled" && win
        ? null
        : callouts;
}

/**
 * The calls shown, keyed by their stop and the time they were shown from, so arriving on their stop plays them afresh
 * while turning its pages or moving on past it does not.
 */
function shownCallouts(
    source: ReplaySource,
    shown: ShownReplayCall | null,
    perspective: BoardPerspective,
): BoardCallouts | null {
    if (shown === null) {
        return null;
    }
    const { stateIndex } = stopAt(source.navigation, shown.stop);
    const calls = callsAt(source.calls, stateIndex);
    if (calls.length === 0) {
        return null;
    }
    return {
        announced: shown.announce,
        items: boardCallouts(calls, perspective.bottomSeat, source.startTable),
        key: `call-${shown.stop}-${shown.at}`,
    };
}

/** Where the page stands: at a stop, or on the seating over the table as the game started, before any stop. */
export interface ReplayPlace {
    readonly cursor: ReplayCursor;
    readonly perspective: BoardPerspective;
    /** The seating shows, while the replay waits for its reader at its start. */
    readonly seating: boolean;
    readonly showHints: boolean;
    readonly showRonpai: boolean;
    readonly hoveredTile: number | null;
    readonly armedTile: number | null;
    readonly shownCall: ShownReplayCall | null;
    /** A single step forward arrived at the stop (`steppedStop`), so its result stages. */
    readonly steppedOnto: boolean;
    /** The stickers an observed game shows now, none for a saved game's replay. */
    readonly stickers: readonly SeatSticker[];
    /** The observe stream an observed game grows from, null for a saved game's replay. */
    readonly observe: { readonly ended: boolean; readonly gone: boolean } | null;
    readonly wallOpen: boolean;
}

interface FaceUpSeat {
    readonly player: PlayerState;
    readonly waits: readonly number[];
}

function faceUpSeats(table: TableState, perspective: BoardPerspective): FaceUpSeat[] {
    return table.players
        .filter(({ seat }) => isFaceUp(table, seat, perspective))
        .map((player) => ({ player, waits: settledWaits(player) }));
}

function plateWaits(
    table: TableState,
    seats: readonly FaceUpSeat[],
    bottomSeat: number,
): BoardWaits[] {
    const seen = seenTiles(
        table,
        seats.map(({ player }) => player.seat),
    );
    return seats
        .map(({ player, waits }) => ({
            isFuriten: isFuriten(waits, player),
            position: seatPosition(table, bottomSeat, player.seat),
            tiles: waits.map((kind) => ({ face: kindFace(kind), left: copiesLeft(kind, seen) })),
        }))
        .filter(({ tiles }) => tiles.length > 0);
}

function ronpaiTileIds(seats: readonly FaceUpSeat[]): ReadonlySet<number> {
    return new Set(
        seats.flatMap((holder) => {
            const dealIns = new Set(
                seats.flatMap((waiter) => (waiter === holder ? [] : waiter.waits)),
            );
            return holder.player.tiles.filter((tileId) => dealIns.has(tileType(tileId)));
        }),
    );
}

function markHand(
    player: BoardPlayerDisplay,
    markTile: (tile: HandTile) => HandTile,
): BoardPlayerDisplay {
    return {
        ...player,
        drawnTile: player.drawnTile && markTile(player.drawnTile),
        hand: player.hand.map(markTile),
    };
}

function ronpaiKinds(seats: readonly FaceUpSeat[]): TileFace[] {
    return [...new Set(seats.flatMap(({ waits }) => waits))].map(kindFace);
}

function markRonpai(board: BoardDisplayState, seats: readonly FaceUpSeat[]): BoardDisplayState {
    const tileIds = ronpaiTileIds(seats);
    function markTile(tile: HandTile): HandTile {
        return tile.show === "concealed" ||
            tile.state !== undefined ||
            tile.tileId === undefined ||
            !tileIds.has(tile.tileId)
            ? tile
            : { ...tile, ronpai: true };
    }
    return {
        ...board,
        players: board.players.map((player) => markHand(player, markTile)),
        ronpaiKinds: ronpaiKinds(seats),
    };
}

function liftTile(board: BoardDisplayState, tileId: number): BoardDisplayState {
    function lift(tile: HandTile): HandTile {
        return tile.show !== "concealed" && tile.state === undefined && tile.tileId === tileId
            ? { ...tile, armed: true }
            : tile;
    }
    return {
        ...board,
        players: board.players.map((player) =>
            player.position === "bottom" ? markHand(player, lift) : player,
        ),
    };
}

function ukeire(
    table: TableState,
    seat: number,
    { melds, tiles }: Pick<PlayerState, "melds" | "tiles">,
): TileCounts["tiles"] {
    const melded = melds.flatMap((meld) => meld.tileIds);
    const seen = seenTiles(table, [seat]);
    return acceptedKinds(countKinds(tiles), countKinds(melded), table.mode).map((kind) => ({
        face: kindFace(kind),
        left: copiesLeft(kind, seen),
    }));
}

function ukeireHeading(tiles: TileCounts["tiles"]): string {
    let left = 0;
    for (const tile of tiles) {
        left += tile.left;
    }
    return t("replay.ukeire.heading", {
        kinds: t("replay.ukeire.kinds", { count: tiles.length }),
        tiles: t("replay.ukeire.tiles", { count: left }),
    });
}

function ukeirePanel(
    table: TableState,
    bottomSeat: number,
    pointed: number | null,
): TileCounts | null {
    const player = table.players.find(({ seat }) => seat === bottomSeat);
    if (player === undefined || pointed === null) {
        return null;
    }
    const hand = player.tiles.length % 3 === 2 ? handAfterDiscard(player, pointed) : player;
    const tiles = ukeire(table, bottomSeat, hand);
    return {
        heading: ukeireHeading(tiles),
        isFuriten: isFuriten(settledWaits(hand), hand),
        tiles,
    };
}

/** The stop's board and panel, or the seating over the table as the game started, which shows no call. */
function stopBoard(
    source: ReplaySource,
    {
        armedTile,
        cursor,
        hoveredTile,
        observe,
        perspective,
        seating,
        showHints,
        showRonpai,
        shownCall,
        steppedOnto,
    }: ReplayPlace,
): Pick<ReplayDisplay, "board" | "callouts" | "overlay" | "tileCounts" | "waits"> {
    if (seating) {
        return {
            board: tableStateToDisplayState(source.startTable, perspective),
            callouts: null,
            overlay: replaySeatingPanel(source.startTable, perspective.bottomSeat),
            tileCounts: null,
            waits: [],
        };
    }
    const { stateIndex } = stopAt(source.navigation, cursor.stop);
    const table = tableAt(source.tables, stateIndex);
    const callouts = shownCallouts(source, shownCall, perspective);
    const overGameEnd = false;
    const overlay = tablePanel(table, {
        bottomSeat: perspective.bottomSeat,
        overGameEnd,
        page: cursor.page,
        resultPresentation: resultPresentationAt(source, cursor, {
            observing: observe !== null,
            steppedOnto,
        }),
        viewerFuriten: false,
        viewerSeat: null,
    });
    const seats = showHints || showRonpai ? faceUpSeats(table, perspective) : [];
    const board = tableStateToDisplayState(
        tableUnpaidUnderResult(table, { overGameEnd }),
        perspective,
    );
    const marked = board !== null && showRonpai ? markRonpai(board, seats) : board;
    return {
        board: marked !== null && armedTile !== null ? liftTile(marked, armedTile) : marked,
        callouts: calloutsOver(overlay, callouts),
        overlay,
        tileCounts: showHints
            ? ukeirePanel(table, perspective.bottomSeat, armedTile ?? hoveredTile)
            : null,
        waits: showHints ? plateWaits(table, seats, perspective.bottomSeat) : [],
    };
}

function seatName({ players }: TableState, seat: number): string {
    return (
        players.find((player) => player.seat === seat)?.name ??
        t("game.seat.fallback_name", { seat })
    );
}

interface WallView {
    readonly bottomSeat: number;
    readonly comingDraws: readonly WallDraw[];
    readonly table: TableState;
    readonly unsettled: number | null;
}

function drawnShade(settled: boolean, byViewedSeat: boolean): RevealedWallTile["shade"] {
    if (settled) {
        return byViewedSeat ? "gone_to_viewed_seat" : "gone";
    }
    return byViewedSeat ? "coming_to_viewed_seat" : "none";
}

function revealedTile(
    { state, tileId }: WallTile,
    { bottomSeat, comingDraws, table, unsettled }: WallView,
    drawnAs: "draw" | "replacement",
): RevealedWallTile {
    const asReplacement = drawnAs === "replacement";
    const face = tile136toString(tileId, table.hasAkadora);
    const tile = spokenTileName(face);
    const plain: RevealedWallTile = { face, shade: "none", title: tile };
    const retired: RevealedWallTile = {
        ...plain,
        shade: "gone",
        title: t("replay.wall.tile_retired", { tile }),
    };
    const coming = comingDraws.find(
        (draw) => draw.tileId === tileId && draw.asReplacement === asReplacement,
    );
    if (coming !== undefined) {
        const next = coming === comingDraws[0];
        const name = seatName(table, coming.seat);
        return {
            ...plain,
            shade: coming.seat === bottomSeat ? "coming_to_viewed_seat" : "none",
            title: t(next ? "replay.wall.tile_next" : "replay.wall.tile_later", { name, tile }),
        };
    }
    switch (state.kind) {
        case "untouched": {
            return plain;
        }
        case "retired": {
            return asReplacement ? plain : retired;
        }
        case "taken": {
            if (state.asReplacement && !asReplacement) {
                return retired;
            }
            const byViewedSeat = state.asReplacement === asReplacement && state.seat === bottomSeat;
            return {
                ...plain,
                shade: drawnShade(tileId !== unsettled, byViewedSeat),
                title: t("replay.wall.tile_taken", { name: seatName(table, state.seat), tile }),
            };
        }
        default: {
            return assertNever(state);
        }
    }
}

function unrevealedIndicator(tile: RevealedWallTile): RevealedWallTile {
    return {
        ...tile,
        shade: "unrevealed",
        title: t("replay.wall.tile_unrevealed", { tile: tile.title }),
    };
}

function revealedStacks(table: TableState): Readonly<Partial<Record<ShownWallSection, number>>> {
    const uraShown = (table.roundEndResult?.winners ?? []).map(
        ({ uraDoraIndicators }) => uraDoraIndicators.length,
    );
    return {
        dora_indicators: table.doraIndicators.length,
        ura_dora_indicators: Math.max(0, ...uraShown),
    };
}

function wallSections(
    { events, navigation }: ReplaySource,
    { cursor, perspective: { bottomSeat } }: ReplayPlace,
    table: TableState,
    wall: readonly number[],
): RevealedWallSection[] {
    const { stateIndex } = stopAt(navigation, cursor.stop);
    const { firstStop } = cursorRound(navigation, cursor);
    const deal = stopAt(navigation, firstStop).moveEntry;
    const nextDeal = events.findIndex(
        ({ type }, entry) => entry > deal && type === "round_started",
    );
    const wholeRound: WallRound = {
        eventsFromDeal: events.slice(deal, nextDeal === -1 ? undefined : nextDeal),
        seatCount: table.players.length,
        wall,
    };
    const eventsSoFar = events.slice(deal, stateIndex);
    const drawnSoFar = eventsSoFar.filter(({ type }) => type === "draw").length;
    const comingDraws = drawsWithPossibleOnesAfterTheEnd(wholeRound).slice(drawnSoFar);
    const progress = wallProgress({ ...wholeRound, eventsFromDeal: eventsSoFar });
    const view: WallView = {
        bottomSeat,
        comingDraws,
        table,
        unsettled: unsettledDraw(eventsSoFar),
    };
    const laterReplacements = replacementsFromLiveWall(wholeRound).flatMap((tileId) =>
        progress
            .filter((tile) => tile.tileId === tileId)
            .map((tile) => revealedTile(tile, view, "replacement")),
    );
    const revealed = revealedStacks(table);
    return SHOWN_WALL_SECTIONS.map((section) => {
        const tiles = progress
            .filter((tile) => tile.section === section)
            .map((tile) => revealedTile(tile, view, section === "draws" ? "draw" : "replacement"))
            .map((tile, stack) =>
                stack < (revealed[section] ?? Infinity) ? tile : unrevealedIndicator(tile),
            );
        return {
            section,
            tiles: section === "replacement_tiles" ? [...tiles, ...laterReplacements] : tiles,
        };
    });
}

function revealedWall(source: ReplaySource, place: ReplayPlace): RevealedWall | null {
    if (place.observe !== null || place.seating) {
        return null;
    }
    const { stateIndex } = stopAt(source.navigation, place.cursor.stop);
    const table = tableAt(source.tables, stateIndex);
    const { hasAkadora, wall, wallHash, wallSalt } = table;
    return wall === null || wallHash === null || wallSalt === null
        ? null
        : {
              code: wallCode(wall, hasAkadora),
              hash: wallHash,
              rules: gameRulesDisplay(table, null),
              salt: wallSalt,
              sections: place.wallOpen ? wallSections(source, place, table, wall) : [],
          };
}

/** What the page shows at its place: the board and its panel, the round and step and the moves. */
export function replayDisplay(source: ReplaySource, place: ReplayPlace): ReplayDisplay {
    const { cursor } = place;
    const nav = source.navigation;
    const round = cursorRound(nav, cursor);
    const position = roundPosition(nav, cursor);
    const stream = streamState(place.observe);
    const incomplete = incompleteness(source, stream);
    const shown = stopBoard(source, place);
    const mode = place.observe === null ? "replay" : "observe";
    return {
        ...shown,
        endNotice: endNotice(source, cursor, stream),
        incomplete,
        motion: {
            mode,
            sequence: place.seating ? -1 : cursor.stop,
        },
        moves: replayMoves(nav, cursor, place.perspective.bottomSeat),
        offersAiReview:
            place.observe === null &&
            incomplete === null &&
            source.startTable.mode.isExportableForReview,
        panelFade: panelFade(shown.overlay?.kind, mode),
        roundName: formatRoundName(round.wind, round.roundInWind, round.honba),
        rounds: roundRows(nav, position.round),
        step: { count: round.stopCount, index: position.step + 1 },
        stickers: boardStickers(place.stickers, place.perspective.bottomSeat, source.startTable),
        stream,
        wall: revealedWall(source, place),
    };
}
