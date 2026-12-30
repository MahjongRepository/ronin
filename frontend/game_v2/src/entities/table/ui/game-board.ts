import { pageCompassDora, pageKitaByPlate } from "@ronin/shared/board-appearance";
import { type TemplateResult, html, nothing } from "lit-html";
import { type DirectiveResult } from "lit-html/directive.js";
import { keyed } from "lit-html/directives/keyed.js";
import { repeat } from "lit-html/directives/repeat.js";

import { SIDEWAYS_UNITS, STACKED_DEPTH, UPRIGHT_DEPTH } from "@/entities/table/lib/board-constants";
import { CALLOUT_MS, riichiPlace } from "@/entities/table/lib/callouts";
import { atPosition } from "@/entities/table/lib/seat-position";
import { STICKER_MS } from "@/entities/table/lib/stickers";
import { type MeldShape, type StripContent } from "@/entities/table/lib/strip-layout";
import { type PanelFade } from "@/entities/table/lib/table-panel";
import {
    type BoardCallout,
    type BoardCallouts,
    type BoardCenterInfo,
    type BoardDisplayState,
    type BoardMotionCue,
    type BoardMotionPreview,
    type BoardNameplate,
    type BoardPlayerDisplay,
    type BoardSticker,
    type BoardStickers,
    type BoardWaits,
    type NorthsPlace,
    SEAT_POSITIONS,
    SEAT_TURNS,
    type SeatPosition,
    type TileCounts,
} from "@/entities/table/model/board-types";
import {
    Discards,
    FlatTile,
    Hand,
    Meld,
    type MeldTile,
    type RiverOverflow,
    type SeatTurn,
    Tile,
    type TileAction,
    TileBack,
    spokenTileName,
} from "@/entities/tile";
import { type GameMode } from "@/shared/game-mode";
import { WIND_SCRIPT_LANGS, formatList, pageWindScript, t } from "@/shared/i18n";

import { sizeBoard } from "./board-geometry-directive";
import { animateBoard } from "./board-motion-directive";
import { type BoardNotice, BoardNotices, NoticeAnnouncements } from "./board-notices";
import { DORA_FOCUS_KEY } from "./board-parts";
import { WallTileIcon } from "./center-count-icons";
import { HonbaStickIcon } from "./honba-stick-icon";
import { markPointedKinds } from "./match-tint-directive";
import { Nameplates, type SeatView } from "./nameplate";
import { NorthRack, Norths } from "./norths";
import { fadeLeavingPanel, holdPanel } from "./panel-motion-directive";
import { RiichiStickIcon } from "./riichi-stick-icon";
import { alignShine } from "./shine-sync";
import { StickerMenus, type StickerMutesProps } from "./sticker-mutes";
import { TileCountsPanel } from "./tile-counts-panel";
import { FuritenLabel, NoYakuLabel } from "./wait-labels";

/** How the bottom seat's hand is played: what a selectable tile does and where its tap goes. */
interface LocalHandInput {
    readonly onTile: (tileId: number) => void;
    readonly tileAction: TileAction;
}

interface DoraPress {
    readonly opens: string;
    readonly onPress: () => void;
    readonly controls?: { readonly id: string; readonly expanded: boolean };
}

interface GameBoardProps {
    readonly doraPress?: DoraPress;
    readonly compassDora?: boolean;
    readonly kitaByPlate?: boolean;
    readonly panelFade?: PanelFade;
    readonly motion?: BoardMotionCue;
    readonly motionPreview?: BoardMotionPreview;
    /** Whether the player leaves the board's animations on; on when omitted. */
    readonly animationsOn?: boolean;
    readonly debug: boolean;
    readonly overlay?: TemplateResult;
    readonly state: BoardDisplayState | null;
    /** The game the empty table waits for: which seats it draws and whether its places leave room for set-aside Norths. */
    readonly modeWithoutState?: GameMode;
    /** The decision's controls (its countdown, offers and pass), by the bottom seat's hand. */
    readonly actions?: TemplateResult;
    readonly decisionCapacity?: number;
    readonly localHand?: LocalHandInput;
    /** The notices over the table; given, even empty, the board keeps their live region for the next one. */
    readonly notices?: readonly BoardNotice[];
    /** The leave question, over the overlay's own panel, which goes on beneath it as if the question were not there. */
    readonly question?: TemplateResult;
    /** The overlay's panel blocks the board: everything under it takes no input, by keyboard or pointer. */
    readonly inert?: boolean;
    /** Views the table from the seat whose plate (or, but the bottom's, centre score) was pressed: a replay's; else they take no press. */
    readonly onViewSeat?: SeatView;
    /** The page's own controls (the settings: sound and the connection), in the board's top-right corner. */
    readonly menu?: TemplateResult;
    readonly fullscreen?: TemplateResult;
    /** The page's way out, in its own place by the menu. */
    readonly leave?: TemplateResult;
    /**
     * The calls shown by their seats for a moment, over the table and never over the local hand; they take no input.
     * Each new announced showing is read out once, by its seats' names.
     */
    readonly callouts?: BoardCallouts | null;
    /** The stickers shown beside their plate on the field side, over the settled tiles and under the controls and popups; they take no input. */
    readonly stickers?: BoardStickers;
    readonly waits?: readonly BoardWaits[];
    readonly tileCounts?: TileCounts | null;
    /** The opponents' plates' buttons that hide or show their stickers, a live seat's; none on other boards. */
    readonly stickerMutes?: StickerMutesProps;
    /** A seated player's sticker button, in its slot in the bottom right corner; given, the board's geometry makes the slot. */
    readonly stickerPicker?: TemplateResult;
    /**
     * How long the overlay stays hidden before it fades in (`panelHoldMs`); none shows it at once. Only its first
     * showing counts: a panel already open never hides again.
     */
    readonly overlayHoldMs?: number | null;
    /**
     * Which overlay shows: a new key draws a new one, its first showing (and hold) decided afresh, as a replay's
     * seating closing onto a result needs; the same key keeps it across panels and pages.
     */
    readonly overlayKey?: string;
    /** The bottom seat is furiten: a played board labels its hand with the mark. */
    readonly furiten?: boolean;
    /** Whether pointing at a tile of the bottom hand tints the table's other tiles of its kind, and the dora shine. */
    readonly hints?: boolean;
    /** The play switches, or a replay's button that hides its controls, in their slot on the foreground band's side away from the decisions. */
    readonly switches?: TemplateResult;
    /**
     * A replay's controls, over the foreground band in the decisions' place, and in the switches' where the band shares
     * the core's corners (a board that shows them plays no hand), and what it shows in the notices' place under any
     * notice (its position), and whether the rivers mark tsumogiri.
     */
    readonly replay?: {
        readonly controls: TemplateResult;
        readonly status: TemplateResult;
        readonly marksTsumogiri?: boolean;
        readonly observed?: boolean;
        readonly liveDetail?: string | null;
    };
    readonly input?: DirectiveResult;
}

function handPose(seat: SeatPosition): { readonly standing: true } | { readonly turn: SeatTurn } {
    return seat === "bottom" ? { standing: true } : { turn: SEAT_TURNS[seat] };
}

function HandArea(
    seat: SeatPosition,
    player: BoardPlayerDisplay | null,
    input?: LocalHandInput,
): TemplateResult {
    return html`<div class="board-area board-area--${seat}-hand" data-area="${seat}-hand">
        ${player ? Hand({ drawnTile: player.drawnTile, tiles: player.hand, ...handPose(seat), ...input }) : ""}
    </div>`;
}

/** Whether a seat's hand shows any face, so its tiles lie on the table rather than stand as backs. */
function handRevealed(player: BoardPlayerDisplay | null): boolean {
    const tiles = player ? [...player.hand, ...(player.drawnTile ? [player.drawnTile] : [])] : [];
    return tiles.some((tile) => tile.show === "face");
}

/**
 * A seat's melds, newest first from the hand outward, so the first meld lies farthest right; the one an offer refers to
 * marked as its source.
 */
function MeldsArea(seat: SeatPosition, player: BoardPlayerDisplay | null): TemplateResult {
    const melds = player?.melds ?? [];
    return html`<div class="board-area board-melds board-area--${seat}-melds" data-area="${seat}-melds">
        ${melds
            .map((tiles, index) =>
                Meld(tiles, {
                    onTable: true,
                    source: index === player?.sourceMeld,
                    turn: SEAT_TURNS[seat],
                }),
            )
            .toReversed()}
    </div>`;
}

/** Each seat's river past its third row: a side river wraps toward its seat's edge, a top or bottom one runs on. */
const RIVER_OVERFLOW: Readonly<Record<SeatPosition, RiverOverflow>> = {
    bottom: "run-on",
    left: "wrap",
    right: "wrap",
    top: "run-on",
};

/**
 * A seat's river: its area the turned footprint of a normal river at its place in the pinwheel, its rows and slots laid
 * along the screen's axes from the centre's corner, never in a turned frame.
 */
function River(seat: SeatPosition, player: BoardPlayerDisplay | null): TemplateResult {
    const underStack = seat === "top" && meldShapes(player).some(isStacked);
    return html`<div class="board-area board-river board-river--${seat}${underStack ? " board-river--under-stack" : ""}" data-area="${seat}-discards">
        ${player ? Discards(player.discards, RIVER_OVERFLOW[seat], SEAT_TURNS[seat]) : ""}
    </div>`;
}

const STRIP_SEATS: readonly SeatPosition[] = ["right", "top", "left"];

function takenPositions(
    state: BoardDisplayState | null,
    seatCount?: number,
): readonly SeatPosition[] {
    return state === null
        ? SEAT_POSITIONS.slice(0, seatCount)
        : state.players.map(({ position }) => position);
}

/** How long a laid meld is, in its tiles' widths: a sideways or stacked tile lies as long as a tile is tall. */
function meldUnits(tiles: readonly MeldTile[]): number {
    return tiles.reduce(
        (sum, tile) =>
            sum + (tile.kind === "sideways" || tile.kind === "stacked" ? SIDEWAYS_UNITS : 1),
        0,
    );
}

/** A laid meld's shape: a kan's stacked pair is two tiles deep, any other tile an upright one's height. */
function meldShape(tiles: readonly MeldTile[]): MeldShape {
    const units = meldUnits(tiles);
    const stacked = tiles.some((tile) => tile.kind === "stacked");
    return { depth: stacked ? STACKED_DEPTH : UPRIGHT_DEPTH, units };
}

function isStacked({ depth }: MeldShape): boolean {
    return depth === STACKED_DEPTH;
}

/** A seat's melds' shapes, newest first. */
function meldShapes(player: BoardPlayerDisplay | null): readonly MeldShape[] {
    return (player?.melds ?? []).toReversed().map(meldShape);
}

/** What an opponent's strip is laid out from: its hand's tiles, whether one is drawn apart, its melds newest first. */
function stripContent(player: BoardPlayerDisplay | null, place: NorthsPlace): StripContent {
    const drawn = player?.drawnTile !== undefined;
    return {
        drawn,
        hand: (player?.hand.length ?? 0) + (drawn ? 1 : 0),
        keepsNorth: place === "corner" && player?.norths !== undefined,
        melds: meldShapes(player),
    };
}

function seatPlayer(
    state: BoardDisplayState | null,
    seat: SeatPosition,
): BoardPlayerDisplay | null {
    return state === null ? null : (atPosition(state.players, seat) ?? null);
}

/** A seat's set-aside Norths in `place`, in a mode that has them. */
function NorthsArea(
    seat: SeatPosition,
    state: BoardDisplayState | null,
    place: NorthsPlace,
): TemplateResult | typeof nothing {
    const norths = seatPlayer(state, seat)?.norths;
    if (norths === undefined) {
        return nothing;
    }
    const Area = place === "plate" ? NorthRack : Norths;
    return Area(seat, norths, state?.sourceNorth);
}

/** What a seat's strip draws past its tiles: where its Norths lie, and the hand's input, which only the bottom one holds. */
interface StripOptions {
    readonly input?: LocalHandInput;
    readonly northsPlace: NorthsPlace;
}

/**
 * A seat's strip: its hand, then its melds newest first from the hand outward, then its set-aside Norths where they lie in the corner. An opponent's stands in its area, its
 * frame turned to its seat from the area's corner at its hand's start, its melds in one line at `stripLayout`'s shared scale; the own row stands in the hand's slot, its melds scaled to
 * end before the board's edge.
 */
function Strip(
    seat: SeatPosition,
    state: BoardDisplayState | null,
    { input, northsPlace }: StripOptions,
): TemplateResult {
    const player = seatPlayer(state, seat);
    const norths = northsPlace === "corner" ? NorthsArea(seat, state, northsPlace) : nothing;
    if (seat === "bottom") {
        return html`<div class="board-local">
            ${HandArea(seat, player, input)}${MeldsArea(seat, player)}${norths}
        </div>`;
    }
    if (seat === "top") {
        return html`<div class="board-strip board-strip--top">
                <div class="board-strip__frame">${MeldsArea(seat, player)}${norths}</div>
            </div>
            <div class="board-strip board-strip--top-hand${handRevealed(player) ? " board-strip--revealed" : ""}">
                <div class="board-strip__frame">${HandArea(seat, player)}</div>
            </div>`;
    }
    return html`<div class="board-strip board-strip--${seat}">
        <div class="board-strip__frame">${HandArea(seat, player)}${MeldsArea(seat, player)}${norths}</div>
    </div>`;
}

const ZONE_SEATS: readonly SeatPosition[] = ["left", "right", "top"];

function Zones(positions: readonly SeatPosition[]): TemplateResult {
    return html`<div class="board-zones" aria-hidden="true">
        ${ZONE_SEATS.filter((seat) => positions.includes(seat)).map(
            (seat) => html`<span class="board-zones__field board-zones__field--${seat}"></span>`,
        )}
    </div>`;
}

const DORA_SLOTS = 5;

/**
 * The pooled counters: the dora indicators turned so far, a back in each slot still to turn, and the table's honba and
 * riichi sticks as icon and number, which the centre does not repeat.
 */
function DoraDisplay(
    center: BoardCenterInfo,
    inCompass: boolean,
    press: DoraPress | null,
): TemplateResult {
    const indicators = center.doraIndicators;
    const backs = Math.max(0, DORA_SLOTS - indicators.length);
    const tiles = html`${indicators.map((face) => html`<span class="board-dora__tile">${Tile(face, "face")}</span>`)}
                ${Array.from({ length: backs }, () => html`<span class="board-dora__tile">${TileBack()}</span>`)}`;
    return html`
        <div class="board-dora ${inCompass ? "board-dora--compass" : ""}">
            ${
                press === null
                    ? html`<div class="board-dora__tiles" role="group" aria-label=${t("game.board.dora_indicators")}>
                          ${tiles}
                      </div>`
                    : html`<button
                          type="button"
                          class="board-dora__tiles"
                          data-wall-opener
                          data-focus-key=${DORA_FOCUS_KEY}
                          aria-haspopup=${press.controls ? nothing : "dialog"}
                          aria-controls=${press.controls?.id ?? nothing}
                          aria-expanded=${press.controls ? String(press.controls.expanded) : nothing}
                          aria-label=${t("game.board.dora_opens", { opens: press.opens, tiles: formatList(indicators.map(spokenTileName)) })}
                          @click=${press.onPress}
                      >
                          ${tiles}
                      </button>`
            }
        </div>
    `;
}

/** A score in hundreds with its last two digits apart (`250` `00`); a score is whole hundreds. */
function ScoreFigures(score: string): TemplateResult {
    const split = /^(?<hundreds>[+-]?\d+)00$/u.exec(score);
    return split?.groups === undefined
        ? html`${score}`
        : html`${split.groups.hundreds}<span class="board-center__hundreds">00</span>`;
}

/**
 * A seat's side of the centre, turned to face it: its wind (the dealer's, East, on a muted red chip) and score, or while a plate is
 * hovered (or the centre, standing for the bottom plate, is hovered) its difference from that plate's seat, and above them its riichi stick once its riichi stands. A
 * bar along its edge marks whose turn it is. Where pressing a plate views from its seat, so does a pointer's press of
 * another seat's score; the keyboard's is the plate's.
 */
function CenterSeat(
    plate: BoardNameplate,
    positions: readonly SeatPosition[],
    onView: ((seat: SeatPosition) => void) | null,
): TemplateResult {
    const { position } = plate;
    const classes = [
        "board-center__seat",
        `board-center__seat--${position}`,
        plate.isCurrent ? "board-center__seat--current" : "",
        plate.isDealer ? "board-center__seat--dealer" : "",
    ]
        .filter(Boolean)
        .join(" ");
    const diffs = positions
        .filter((other) => other !== position)
        .map(
            (other) =>
                html`<span class="board-center__diff board-center__diff--${other}"
                >${ScoreFigures(plate.scoreDiffs[other])}</span
            >`,
        );
    const viewable = onView !== null && position !== "bottom";
    return html`<div class=${classes}>
        <span class="board-center__riichi ${plate.isRiichi ? "" : "board-center__riichi--none"}"></span>
        <span
            class="board-center__score-line ${viewable ? "board-center__score-line--view" : ""}"
            title=${viewable ? t("replay.links.view_from", { player: plate.name }) : nothing}
            @click=${viewable ? () => onView(position) : nothing}
            ><span class="board-center__wind" lang=${WIND_SCRIPT_LANGS[pageWindScript()]}>${plate.wind}</span
            ><span class="board-center__score">${ScoreFigures(plate.score)}</span>${diffs}</span
        >
    </div>`;
}

/**
 * The centre: each seat's wind and score on its side, its riichi stick inside the edge, the turn's bar on it, and in
 * its middle the round over the wall's count and the honba and riichi sticks on the table.
 */
function LiveBadge(detail: string): TemplateResult {
    return html`<button
        type="button"
        class="board-center__live"
        aria-expanded="false"
        data-tip=${detail}
        @click=${(event: Event) => {
            const badge = event.currentTarget;
            if (badge instanceof HTMLElement) {
                badge.setAttribute(
                    "aria-expanded",
                    String(badge.getAttribute("aria-expanded") !== "true"),
                );
            }
        }}
    ><span class="board-center__live-pill"><span class="board-center__live-dot" aria-hidden="true"></span><span class="board-center__live-word">${t("replay.observe.live")}</span></span></button>`;
}

/**
 * A tap on the centre turns the bottom seat's differences on or off where nothing hovers (`data-diffs`, read by the
 * styles under `hover: none`), never a hovering pointer's click; a tap on a score that views from its seat or on the
 * live badge keeps its own action.
 */
function toggleScoreDiffs(event: Event): void {
    const centre = event.currentTarget;
    if (!(centre instanceof HTMLElement)) {
        return;
    }
    if (centre.ownerDocument.defaultView?.matchMedia("(hover: none)").matches !== true) {
        return;
    }
    if (
        event.target instanceof Element &&
        event.target.closest(
            ".board-center__score-line--view, .board-center__live, button.board-dora__tiles",
        ) !== null
    ) {
        return;
    }
    centre.toggleAttribute("data-diffs");
}

/** The counts line's characters, the wall's always two: a held draw keeps its old count showing past the drop to 9. */
function countsChars({
    honbaSticks,
    riichiSticks,
    tilesRemaining,
}: BoardDisplayState["center"]): number {
    return `${String(tilesRemaining).padStart(2, "0")}${honbaSticks}${riichiSticks}`.length;
}

function CenterInfo(
    { center, nameplates: plates }: BoardDisplayState,
    onView: SeatView | null,
    {
        compassDora,
        doraPress,
        liveDetail,
    }: Readonly<{
        compassDora: boolean;
        doraPress: DoraPress | null;
        liveDetail: string | null;
    }>,
): TemplateResult {
    const positions = plates.map(({ position }) => position);
    return html`
        <div class="board-area board-center" data-area="center" @click=${toggleScoreDiffs}>
            ${plates.map((plate) => CenterSeat(plate, positions, onView))}
            <div
                class="board-center__info"
                style="--counts-chars: ${countsChars(center)}"
            >
                ${compassDora ? DoraDisplay(center, true, doraPress) : nothing}
                <div class="board-center__round">${center.roundDisplay}</div>
                <div class="board-center__counts">
                    <span class="board-center__count board-center__count--wall" title=${t("game.board.wall_title")}
                        >${WallTileIcon()}<span class="board-center__label">${t("game.board.wall")}</span>
                        <span class="board-center__figure ${center.wallRunningOut ? "board-center__figure--running-out" : ""}" data-count-hold="wall">${center.tilesRemaining}</span></span
                    >
                    <span class="board-center__sticks">
                        <span class="board-center__count" title=${t("game.board.honba")}
                            >${HonbaStickIcon()}<span class="board-center__label">${t("game.board.honba")}</span>
                            <span class="board-center__figure">${center.honbaSticks}</span></span
                        >
                        <span class="board-center__count" title=${t("game.board.riichi_sticks_title")}
                            >${RiichiStickIcon()}<span class="board-center__label">${t("game.board.riichi_sticks")}</span>
                            <span class="board-center__figure">${center.riichiSticks}</span></span
                        >
                    </span>
                </div>
                ${liveDetail === null ? nothing : LiveBadge(liveDetail)}
            </div>
        </div>
    `;
}

function Callout(callout: BoardCallout): TemplateResult {
    const { kind, label, position } = callout;
    const word = html`<span class="board-callout__word">${label}</span>`;
    const seated = `board-callout board-callout--${position} board-callout--${kind}`;
    if (callout.kind !== "riichi") {
        return html`<div class=${seated}>${word}</div>`;
    }
    const { rowOrSideColumn } = riichiPlace(position, callout.riverIndex);
    return html`<div
        class=${seated}
        style="--riichi-middle: var(--geo-shown-riichi-${position}-${rowOrSideColumn})"
    >${word}</div>`;
}

/**
 * The calls by their seats, each over its caller's river; a new showing (a new key) is drawn afresh, so its animation
 * plays from the start, over the time a call shows.
 */
function Callouts(callouts: BoardCallouts): TemplateResult {
    return html`${keyed(
        callouts.key,
        html`<div class="board-callouts" style="--callout-ms: ${CALLOUT_MS}ms" aria-hidden="true">${callouts.items.map(
            (item) => Callout(item),
        )}</div>`,
    )}`;
}

function calloutWords(callouts: BoardCallouts, state: BoardDisplayState | null): string {
    return formatList(
        callouts.items.map(({ label, position }) => {
            const name = state === null ? undefined : atPosition(state.nameplates, position)?.name;
            return name === undefined ? label : t("game.board.call", { call: label, name });
        }),
    );
}

/**
 * The calls as a polite live region of their own, each announced showing read once: a new showing is a new key, a
 * redraw none.
 */
function CalloutAnnouncements(
    callouts: BoardCallouts | null | undefined,
    state: BoardDisplayState | null,
): TemplateResult {
    return html`<div
        class="board-announce board-announce--calls"
        aria-live="polite"
        aria-atomic="false"
        aria-relevant="additions"
    >${
        callouts?.announced === true
            ? keyed(callouts.key, html`<p>${calloutWords(callouts, state)}</p>`)
            : nothing
    }</div>`;
}

function Sticker({ character, face, label, lateMs, position }: BoardSticker): TemplateResult {
    return html`<div
        class="sticker-card sticker-card--${character} board-sticker board-sticker--${position}"
        role="img"
        aria-label=${label}
        dir="ltr"
        style="--sticker-delay: ${-lateMs}ms"
    >${face}</div>`;
}

/**
 * The stickers beside their plate on the field side; each showing is drawn afresh by its own key, so a seat's next sticker plays
 * its animation from the start while a redraw or another seat's sticker leaves it running.
 */
function Stickers(stickers: BoardStickers): TemplateResult {
    return html`<div class="board-stickers" style="--sticker-ms: ${STICKER_MS}ms">${repeat(
        stickers,
        (sticker) => sticker.key,
        Sticker,
    )}</div>`;
}

/** The waits by a seat's plate, past the `rackNorths` tiles of a rack of Norths beside it. */
function WaitsRow({ isFuriten, position, tiles }: BoardWaits, rackNorths: number): TemplateResult {
    return html`<div class="board-waits board-waits--${position}${rackNorths > 0 ? ` board-waits--norths-${rackNorths}` : ""}">
        <div class="board-waits__tiles">${tiles.map(
            ({ face, lacksYaku, left }) =>
                html`<div class="board-waits__tile${lacksYaku === true ? " board-wait-tile--no-yaku" : ""}" role=${lacksYaku === true ? "group" : nothing} aria-label=${lacksYaku === true ? t("game.board.no_yaku") : nothing} data-tile-kind=${face}>${FlatTile(face)}<span class="board-waits__left" data-count-hold="waits-${position}-${face}">${left}</span></div>`,
        )}</div>
        <div class="board-waits__labels">${tiles.some(({ lacksYaku }) => lacksYaku === true) ? NoYakuLabel() : nothing}${isFuriten ? FuritenLabel() : nothing}</div>
    </div>`;
}

/** The furiten mark, a small label in its own slot over the play switches: a dot and the word. */
function FuritenMark(): TemplateResult {
    return html`<span class="board-furiten" title=${t("game.board.furiten_title")}
        ><span class="board-furiten__dot" aria-hidden="true"></span
        ><span class="board-furiten__word">${t("game.board.furiten")}</span></span
    >`;
}

function EmptyCenterArea(): TemplateResult {
    return html`
        <div class="board-area board-center" data-area="center"></div>
    `;
}

/**
 * The board, sized from its own box (docs/game-client-look.md, Composition): the core of the centre and the four
 * rivers in their pinwheel, every seat's badge in the core's corner past its river's first row, the other seats' strips
 * toward the edges, the pooled counters in the top-left corner and the page's own controls (`menu`) in the top-right,
 * and over the foreground band the bottom seat's hand and melds with the decision's controls and the play switches,
 * when given, beside it; a board the viewer plays (`localHand`) also shows its furiten mark while it is. On a replay, pressing a badge, or another seat's
 * score, views from its seat. Calls show over their seats' rivers for a
 * moment, clear of the latest discard, and a win's call shows before the panel over the board does. A seat's sticker
 * shows beside its plate on the field side, over the settled tiles.
 */
function GameBoard(props: GameBoardProps): TemplateResult {
    const { state } = props;
    const onView = props.onViewSeat ?? null;
    const boardClass = [
        "game-board",
        props.localHand ? "game-board--play" : "",
        props.hints ? "game-board--hints" : "",
        props.replay ? "game-board--replay" : "",
        props.replay?.observed ? "game-board--observe" : "",
        props.replay?.marksTsumogiri ? "game-board--marks-tsumogiri" : "",
        import.meta.env.DEV && props.debug ? "game-board--debug" : "",
    ]
        .filter(Boolean)
        .join(" ");
    const bandEnd = props.actions ?? props.replay?.controls;
    const positions = takenPositions(state, props.modeWithoutState?.seatCount);
    const setsNorthsAside =
        state === null
            ? props.modeWithoutState?.setsNorthsAside === true
            : seatPlayer(state, "bottom")?.norths !== undefined;
    const plates = state ? Nameplates(state.nameplates, onView, props.stickerMutes) : null;

    const animationsOn = props.animationsOn ?? true;
    const compassDora = props.compassDora ?? pageCompassDora();
    const northsPlace = (props.kitaByPlate ?? pageKitaByPlate()) ? "plate" : "corner";
    const doraPress = props.doraPress ?? null;
    function rackNorths(seat: SeatPosition): number {
        return northsPlace === "plate" ? (seatPlayer(state, seat)?.norths?.length ?? 0) : 0;
    }
    return html`
        <div
            class="${boardClass}"
            ?data-compass-dora=${compassDora}
            data-ronpai=${state?.ronpaiKinds?.length ? state.ronpaiKinds.join(" ") : nothing}
            data-dora=${props.hints && state?.center.doraKinds.length ? state.center.doraKinds.join(" ") : nothing}
            data-motion=${animationsOn ? nothing : "off"}
            @animationstart=${alignShine}
            ${props.input ?? nothing}
            ${sizeBoard(
                {
                    band: props.replay && props.replay.observed !== true ? "replay" : "play",
                    decisionCapacity: props.decisionCapacity ?? 0,
                    stickers: props.stickerPicker !== undefined,
                },
                {
                    left: stripContent(seatPlayer(state, "left"), northsPlace),
                    right: stripContent(seatPlayer(state, "right"), northsPlace),
                    top: stripContent(seatPlayer(state, "top"), northsPlace),
                },
                setsNorthsAside ? northsPlace : null,
            )}
            ${animateBoard(state, { cue: props.motion, preview: props.motionPreview }, animationsOn)}
            ${fadeLeavingPanel(props.panelFade ?? null, animationsOn)}
            ${markPointedKinds()}
        >
            <div class="board-layout" ?inert=${props.inert ?? false}>
                ${Zones(positions)}
                <div class="board-table">
                    ${plates ? html`${plates.right ?? nothing}${plates.top ?? nothing}${plates.left ?? nothing}${plates.bottom}` : ""}
                    ${props.waits?.map((row) => WaitsRow(row, rackNorths(row.position)))}
                    ${props.stickers?.length ? Stickers(props.stickers) : ""}
                    <div class="board-surface">
                        <div class="board-rivers">
                            ${positions.map((seat) => River(seat, seatPlayer(state, seat)))}
                        </div>
                        ${state ? CenterInfo(state, onView, { compassDora, doraPress, liveDetail: props.replay?.liveDetail ?? null }) : EmptyCenterArea()}
                        <div class="board-strips">
                            ${STRIP_SEATS.filter((seat) => positions.includes(seat)).map((seat) => Strip(seat, state, { northsPlace }))}${northsPlace === "plate" ? positions.map((seat) => NorthsArea(seat, state, northsPlace)) : nothing}
                        </div>
                        ${state && !compassDora ? DoraDisplay(state.center, false, doraPress) : ""}
                    </div>
                    ${props.menu ? html`<div class="board-menu">${props.menu}</div>` : ""}
                    ${props.fullscreen ? html`<div class="board-fullscreen">${props.fullscreen}</div>` : ""}
                    ${props.leave ? html`<div class="board-leave">${props.leave}</div>` : ""}
                    ${props.stickerPicker ? html`<div class="board-sticker-picker">${props.stickerPicker}</div>` : ""}
                    ${state && props.stickerMutes ? StickerMenus(props.stickerMutes, state.nameplates) : ""}
                    ${props.tileCounts ? TileCountsPanel(props.tileCounts) : ""}
                    ${bandEnd ? html`<div class="board-actions" data-area="actions">${bandEnd}</div>` : ""}
                    ${props.switches ?? ""}
                    ${props.localHand !== undefined && props.furiten === true ? FuritenMark() : ""}
                    ${props.notices || props.replay ? BoardNotices(props.notices ?? [], props.replay?.status) : ""}
                    ${props.callouts ? Callouts(props.callouts) : ""}
                </div>
                ${Strip("bottom", state, { input: props.localHand, northsPlace })}
            </div>
            ${props.notices ? NoticeAnnouncements(props.notices) : ""}
            ${CalloutAnnouncements(props.callouts, state)}
            ${
                props.overlay
                    ? keyed(
                          props.overlayKey ?? "",
                          html`<div class="board-overlay" ?inert=${props.question !== undefined} ${holdPanel(props.overlayHoldMs ?? null)}>
                              <div class="board-overlay__panel" data-board-panel>${props.overlay}</div>
                          </div>`,
                      )
                    : ""
            }
            ${
                props.question
                    ? html`<div class="board-overlay board-overlay--question">
                          <div class="board-overlay__panel" data-board-panel>${props.question}</div>
                      </div>`
                    : ""
            }
        </div>
    `;
}

export { GameBoard };
export type { GameBoardProps, LocalHandInput };
