import { type TemplateResult, html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";

import { type SeatTurn, type StandingBackEnd } from "@/entities/tile/lib/tile-body";
import { type TileFace, spokenTileName } from "@/entities/tile/lib/tile-utils";
import { type MessageKey, t } from "@/shared/i18n";

import { StandingTile, Tile, TileBack } from "./tile";

/**
 * Where a tile of the player's own hand stands: one it may play now (declaring riichi, while the riichi toggle is on;
 * armed, once a first finger tap lifted it for the second that discards it), the one its submitted answer played, one
 * the open decision holds back, or one waiting for a decision that would (lifted, once a finger tapped it to point at
 * its kind).
 */
type PlayableState =
    | "selectable"
    | "armed"
    | "declaring"
    | "selected"
    | "disabled"
    | "waiting"
    | "lifted";

type TileAction = "discard" | "riichi_discard";

const TILE_ACTION_LABELS: Readonly<Record<TileAction, MessageKey>> = {
    discard: "game.hand.discard_tile",
    riichi_discard: "game.hand.riichi_discard_tile",
};

/**
 * A tile in a hand: one the view knows, with its tile id when it came from a table, shown face up or as a back by
 * the display's choice; one of the player's own, face up with its id, that a decision may play; or a concealed
 * one, known only by its hand's count, which is always a back.
 */
type HandTile =
    | {
          readonly face: TileFace;
          readonly show: "face" | "back";
          readonly tileId?: number;
          readonly state?: undefined;
          readonly ronpai?: boolean;
          readonly armed?: boolean;
          readonly keyCap?: undefined;
      }
    | {
          readonly face: TileFace;
          readonly show: "face";
          readonly tileId: number;
          readonly state: PlayableState;
          readonly ronpai?: undefined;
          readonly armed?: undefined;
          /** The key that picks it, as its cap shows it under the tile; none without key hints. */
          readonly keyCap?: string;
      }
    | {
          readonly face?: undefined;
          readonly show: "concealed";
          readonly tileId?: undefined;
          readonly state?: undefined;
          readonly ronpai?: undefined;
          readonly armed?: undefined;
          readonly keyCap?: undefined;
      };

interface HandProps {
    readonly tiles: readonly HandTile[];
    readonly drawnTile?: HandTile;
    /** Called with a selectable or declaring tile's id when the player taps it or presses Enter or Space on it. */
    readonly onTile?: (tileId: number) => void;
    readonly tileAction?: TileAction;
    readonly standing?: boolean;
    readonly turn?: SeatTurn;
}

function tileLabel(face: TileFace, action: TileAction | undefined): string {
    const key = action === undefined ? "game.hand.play_tile" : TILE_ACTION_LABELS[action];
    return t(key, { tile: spokenTileName(face) });
}

function TileFaceView(
    tile: HandTile,
    { end, joined }: SlotPlace,
    props: HandProps,
): TemplateResult {
    const { standing, turn } = props;
    if (tile.show !== "face") {
        return TileBack(turn === undefined ? {} : { end, lay: "standing", turn });
    }
    return standing === true ? StandingTile(tile.face) : Tile(tile.face, "face", { joined, turn });
}

interface SlotPlace {
    readonly end: StandingBackEnd;
    readonly extraClass: string;
    readonly joined: boolean;
    readonly paint: string | typeof nothing;
}

/** Whether a side seat's lying run tile lies against the edge of the run tile above it on screen, painted over it. */
function joinedInRun({ tiles, turn }: HandProps, index: number): boolean {
    if (turn === 90) {
        return index > 0;
    }
    return turn === 270 && index < tiles.length - 1;
}

function slotPaint(props: HandProps, fromEnd: number): string | typeof nothing {
    return props.turn === 180 || props.turn === 270 ? `z-index: ${fromEnd}` : nothing;
}

function runSlotPlace(props: HandProps, index: number, count: number): SlotPlace {
    const lowestOnScreen = props.turn === 270 ? 0 : props.tiles.length - 1;
    return {
        end: index === lowestOnScreen ? "shown" : "covered",
        extraClass: "",
        joined: joinedInRun(props, index),
        paint: slotPaint(props, count - index),
    };
}

/** The class of the draw's slot, standing apart from the row. */
export const DRAWN_SLOT_CLASS = "hand-drawn-gap";

function drawnSlotPlace(props: HandProps): SlotPlace {
    return {
        end: "shown",
        extraClass: ` ${DRAWN_SLOT_CLASS}`,
        joined: false,
        paint: slotPaint(props, 1),
    };
}

/** The focus key every tile of the player's own hand holds. */
export const HAND_TILE_FOCUS_KEY = "hand-tile";
export const PLAYABLE_TILE_FOCUS_KEY = "playable-tile";

/**
 * One slot of the hand. A tile of the player's own is always a native button, so it takes focus, Enter and Space,
 * and a turn never moves focus out of the hand: only a selectable, armed or declaring one acts, the others say so with `aria-disabled`
 * (and the selected one, the tile its answer played, with `aria-pressed`, as the armed one has) and ignore a press.
 */
function HandSlot(tile: HandTile, place: SlotPlace, props: HandProps): TemplateResult {
    const { extraClass, paint } = place;
    const slotClass = `hand-tile${extraClass}`;
    if (tile.state === undefined) {
        const ronpai = tile.ronpai === true ? " hand-tile--ronpai" : "";
        const armed = tile.armed === true ? " hand-tile--armed" : "";
        return html`<span class="${slotClass}${ronpai}${armed}" style=${paint} data-tile-id=${tile.tileId ?? ""}>${TileFaceView(tile, place, props)}</span>`;
    }
    const { state, tileId } = tile;
    const acts = state === "selectable" || state === "armed" || state === "declaring";
    function press(): void {
        if (acts) {
            props.onTile?.(tileId);
        }
    }
    return html`<button
        type="button"
        class="${slotClass} hand-tile--${state}"
        data-tile-id=${tileId}
        aria-label=${tileLabel(tile.face, props.tileAction)}
        aria-disabled=${acts ? nothing : "true"}
        aria-pressed=${state === "selected" || state === "armed" ? "true" : nothing}
        aria-keyshortcuts=${tile.keyCap ?? nothing}
        data-focus-key=${acts ? `${HAND_TILE_FOCUS_KEY} ${PLAYABLE_TILE_FOCUS_KEY}` : HAND_TILE_FOCUS_KEY}
        @click=${press}
    >${TileFaceView(tile, place, props)}${
        tile.keyCap === undefined
            ? nothing
            : html`<span class="hand-tile__key" aria-hidden="true">${tile.keyCap}</span>`
    }</button>`;
}

/**
 * The row's slots. A standing hand keeps each tile's slot by its id, so a tile the player moved takes its slot, and
 * the focus on it, along; a lying hand keeps its slots by place, so a reveal shows on the backs it turns.
 */
function RowSlots(props: HandProps, count: number): unknown {
    const { tiles } = props;
    function slot(tile: HandTile, index: number): TemplateResult {
        return HandSlot(tile, runSlotPlace(props, index, count), props);
    }
    if (props.standing !== true) {
        return tiles.map(slot);
    }
    return repeat(tiles, (tile, index) => tile.tileId ?? `place-${index}`, slot);
}

/** Render a horizontal row of mahjong tiles with an optional drawn tile separated by a gap. */
function Hand(props: HandProps): TemplateResult {
    const { drawnTile, tiles } = props;
    const count = tiles.length + (drawnTile === undefined ? 0 : 1);
    return html`<span class="hand"
        >${RowSlots(props, count)}${
            drawnTile ? HandSlot(drawnTile, drawnSlotPlace(props), props) : ""
        }</span
    >`;
}

export { Hand };
export type { HandProps, HandTile, PlayableState, TileAction };
