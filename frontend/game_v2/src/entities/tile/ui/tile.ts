import { pageTileLabels } from "@ronin/shared/tile-labels";
import { html, nothing, svg } from "lit-html";

import {
    BODY_VIEW_WIDTH,
    FACE_ART_VIEW,
    type FaceBox,
    type FaceSuit,
    LYING_BODY,
    STANDING_BODY,
    type SeatTurn,
    type StandingBackEnd,
    type TileBody,
    type TileLay,
    type TileSlot,
    faceArtViewBox,
    flatCardBox,
    lyingSlot,
    standingFaceBox,
    tileBody,
} from "@/entities/tile/lib/tile-body";
import { tileLabel } from "@/entities/tile/lib/tile-labels";
import { type TileFace, plainFace, spokenTileName } from "@/entities/tile/lib/tile-utils";
import { type WindScript, t } from "@/shared/i18n";

const HONOR_GLYPHS: Readonly<Partial<Record<TileFace, string>>> = {
    "1z": "東",
    "2z": "南",
    "3z": "西",
    "4z": "北",
    "5z": "白",
    "6z": "發",
    "7z": "中",
} satisfies Record<Extract<TileFace, `${number}z`>, string>;
const RED_DRAGON: TileFace = "7z";

const TILE_SPRITE_CONTAINER_ID = "tile-sprite";

const HEX_INK = /(?<paint>fill|stroke)="(?<ink>#[0-9a-f]{3,8})"/giu;
const SHADED_INK = "color-mix(in srgb, $<ink>, #000 var(--tile-art-shade, 0%))";

function canMixInks(): boolean {
    return globalThis.CSS?.supports("fill", "color-mix(in srgb, #fff, #000 10%)") === true;
}

/**
 * Put the tile sprite's symbols in the document, in one hidden container that replaces any earlier set's, and mark
 * the root so tiles stop showing their names in place of the faces. Throws on markup holding no tile symbol, such as
 * an error page served in its place.
 */
function injectTileSprite(sprite: string): void {
    const mixesInks = canMixInks();
    const container = document.createElement("div");
    container.id = TILE_SPRITE_CONTAINER_ID;
    container.innerHTML = mixesInks
        ? sprite.replaceAll(HEX_INK, `$<paint>="${SHADED_INK}"`)
        : sprite;
    if (container.querySelector('symbol[id^="tile-"]') === null) {
        throw new Error("the tile sprite holds no tile symbol");
    }
    container.style.display = "none";
    container.setAttribute("aria-hidden", "true");
    document.getElementById(TILE_SPRITE_CONTAINER_ID)?.remove();
    document.body.prepend(container);
    document.documentElement.dataset.tileSprite = "ready";
    document.documentElement.toggleAttribute("data-tile-inks-mixed", mixesInks);
}

/**
 * The dora shine's light, which `.tile__shine-band` fills in its face's unit square: a long streak of warm glaze
 * light rising to the right, soft at its edges and tapering to nothing at its ends; and the masks that fade it out
 * toward the face's four sides, so it never ends in a line.
 */
const SHINE_GRADIENT = `<defs><radialGradient id="tile-shine" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(.5 .5) rotate(-50) scale(1.15 .17)"><stop offset="0" style="stop-color: var(--ronin-tile-glaze-light)" stop-opacity="0.9"/><stop offset="0.3" style="stop-color: var(--ronin-tile-glaze-light)" stop-opacity="0.84"/><stop offset="0.55" style="stop-color: var(--ronin-tile-glaze-light)" stop-opacity="0.52"/><stop offset="0.75" style="stop-color: var(--ronin-tile-glaze-light)" stop-opacity="0.18"/><stop offset="0.9" style="stop-color: var(--ronin-tile-glaze-light)" stop-opacity="0.04"/><stop offset="1" style="stop-color: var(--ronin-tile-glaze-light)" stop-opacity="0"/></radialGradient><linearGradient id="tile-shine-fade-across" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.1" stop-color="#fff"/><stop offset="0.9" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="tile-shine-fade-down" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.1" stop-color="#fff"/><stop offset="0.9" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="tile-shine-across" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"><rect width="1" height="1" fill="url(#tile-shine-fade-across)"/></mask><mask id="tile-shine-down" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="1" height="1"><rect width="1" height="1" fill="url(#tile-shine-fade-down)"/></mask></defs>`;

function injectTileBodies(bodies: string): void {
    const container = document.createElement("div");
    container.innerHTML = bodies;
    const sprite = container.querySelector("svg");
    if (sprite === null || sprite.querySelector('symbol[id^="body-"]') === null) {
        throw new Error("the tile body sprite holds no body symbol");
    }
    sprite.setAttribute("aria-hidden", "true");
    sprite.insertAdjacentHTML("afterbegin", SHINE_GRADIENT);
    Object.assign(sprite.style, {
        height: "0",
        overflow: "hidden",
        position: "absolute",
        width: "0",
    });
    document.body.prepend(sprite);
}

function isRedFive(face: TileFace): boolean {
    return face.startsWith("0");
}

function placeholderFace(face: TileFace): string {
    return HONOR_GLYPHS[face] ?? plainFace(face);
}

function BodyUses({ across, apartId, edge, id, top }: TileBody) {
    const width = inBodyUnits(across);
    const height = inBodyUnits(top + edge);
    const apart =
        apartId === null
            ? nothing
            : svg`<use class="tile__apart" href="#${apartId}" width="${width}" height="${height}"/>`;
    return svg`${apart}<use href="#${id}" width="${width}" height="${height}"/>`;
}

function TileBack(layout: TileLayout = {}) {
    const body = bodyOf("back", layout);
    const width = inBodyUnits(body.across);
    const height = inBodyUnits(body.top + body.edge);
    return html`<span class="tile tile-back" style=${bodyStyle(body, layout)} aria-label=${t("tile.hidden")}>${svg`<svg class="tile__body" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${BodyUses(body)}</svg>`}</span>`;
}

/**
 * Render a mahjong tile with a face identity and a display mode.
 *
 * "face" renders the tile's face sprite over its short name, which the stylesheet hides once the sprite is in the
 * document, so a tile stays readable while the sprite loads or when it never does.
 * "back" renders the tile's back (the face identity is preserved but not visible).
 * `labels` is the script of the face's corner label, the page's setting unless given; null draws none.
 */
function Tile(face: TileFace, show: "face" | "back", options: TileOptions = {}) {
    if (show === "back") {
        return TileBack(options);
    }
    const body = bodyOf("face", options);
    const labels = options.labels === undefined ? pageTileLabels() : options.labels;
    return html`<span class="tile" style=${bodyStyle(body, options)} data-tile-kind=${plainFace(face)} ?data-aka=${isRedFive(face)}>${FaceBody(face, body, labels)}</span>`;
}

function FaceBody(face: TileFace, body: TileBody, labels: WindScript | null) {
    const box = body.face;
    if (box === null) {
        throw new Error("A face-up tile's body must hold a face box");
    }
    const width = inBodyUnits(body.across);
    const height = inBodyUnits(body.top + body.edge);
    const view = faceArtViewBox(faceSuit(face));
    const spread = spreadFaceOverBody(box, artViewBox(view, body.artTurn), {
        across: body.across,
        down: body.top + body.edge,
        surface: { height: body.top, left: 0, top: 0, width: body.across },
        turn: body.artTurn,
    });
    const apartOutline =
        body.apartId === null ? nothing : `--apart-outline: url(#${body.apartId}-outline)`;
    const lyingShine = { height: inBodyUnits(body.top), top: "0", width };
    return svg`<svg class="tile__body" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="${spokenTileName(face)}"><g class=${body.apartId === null ? nothing : "tile__clip"} clip-path="url(#${body.id}-outline)" style=${apartOutline}>${BodyUses(body)}<svg class="tile__face" x="0" y="0" width="${width}" height="${height}" viewBox="${viewBoxOf(spread.viewBox)}" preserveAspectRatio="none"><g transform="${ART_TURNS[body.artTurn](view)}">${FaceArt(face, view, { labels, room: spread.labelRoom, squeeze: { across: LYING_BODY.topShare, turned: body.artTurn % 180 === 90 } })}</g></svg>${Shine(lyingShine)}<rect class="tile__tint" width="${width}" height="${height}"/></g></svg>`;
}

const BODY_VIEW_HEIGHT = BODY_VIEW_WIDTH * STANDING_BODY.height;

/** Where a shine crosses a tile, in body units: its face surface, never its edge. */
interface ShineSurface {
    readonly height: string;
    readonly top: string;
    readonly width: string;
}

const STANDING_SHINE: ShineSurface = {
    height: inBodyUnits(STANDING_BODY.footStart - STANDING_BODY.frontStart),
    top: inBodyUnits(STANDING_BODY.frontStart),
    width: inBodyUnits(1),
};

/**
 * The dora shine over a face's surface, hidden unless the board's hints mark the tile dora and motion is on: the band
 * that sweeps over the ink. The band is twice the face, so its ends never show as it moves.
 */
function Shine({ height, top, width }: ShineSurface) {
    return svg`<svg class="tile__shine" y="${top}" width="${width}" height="${height}" viewBox="0 0 1 1" preserveAspectRatio="none"><g mask="url(#tile-shine-across)"><g mask="url(#tile-shine-down)"><rect class="tile__shine-band" x="-0.5" y="-0.5" width="2" height="2"/></g></g></svg>`;
}
const FACE_LABEL_INSET = { right: 19, top: 36 } as const;
const FACE_LABEL_BASELINE_BELOW_TOP = 92;
const SUITS_BUT_HONORS: readonly FaceSuit[] = ["m", "p", "s"];

function faceSuit(face: TileFace): FaceSuit {
    return SUITS_BUT_HONORS.find((suit) => face.endsWith(suit)) ?? "z";
}

function inBodyUnits(share: number): string {
    return String(Math.round(share * BODY_VIEW_WIDTH * 10_000) / 10_000);
}

function viewBoxOf({ height, left, top, width }: FaceBox): string {
    return [left, top, width, height]
        .map((length) => Math.round(length * 10_000) / 10_000)
        .join(" ");
}

interface TileLayout {
    readonly end?: StandingBackEnd;
    readonly joined?: boolean;
    readonly lay?: TileLay;
    readonly sideways?: boolean;
    readonly turn?: SeatTurn;
}

interface TileOptions extends TileLayout {
    readonly labels?: WindScript | null;
}

function bodyOf(material: "back" | "face", layout: TileLayout): TileBody {
    return tileBody({
        end: layout.end ?? "shown",
        joined: layout.joined === true,
        lay: layout.lay ?? "lying",
        material,
        sideways: layout.sideways === true,
        turn: layout.turn ?? 0,
    });
}

function bodyStyle(body: TileBody, layout: TileLayout): string {
    return [
        `--body-across: ${roundShare(body.across)}`,
        `--body-top: ${roundShare(body.top)}`,
        `--body-down: ${roundShare(body.top + body.edge)}`,
        `--body-turn: ${-(layout.turn ?? 0)}deg`,
        slotStyle(body.slot),
    ].join("; ");
}

function slotStyle({ across, down }: TileSlot): string {
    return `--slot-across-share: ${roundShare(across)}; --slot-down-share: ${roundShare(down)}`;
}

function lyingSlotStyle(layout: TileLayout): string {
    return slotStyle(lyingSlot(layout.turn ?? 0));
}

function roundShare(share: number): string {
    return String(Math.round(share * 10_000) / 10_000);
}

const ART_TURNS: Readonly<Record<SeatTurn, (view: FaceBox) => string>> = {
    0: () => "",
    180: ({ height, left, top, width }) => `rotate(180 ${left + width / 2} ${top + height / 2})`,
    270: ({ left, top, width }) => `translate(0 ${width}) rotate(-90) translate(${-left} ${-top})`,
    90: ({ height, left, top }) => `translate(${height} 0) rotate(90) translate(${-left} ${-top})`,
};

function artViewBox(view: FaceBox, turn: SeatTurn): FaceBox {
    if (turn % 180 === 0) {
        return view;
    }
    return { height: view.width, left: 0, top: 0, width: view.height };
}

interface FaceSpreadFrame {
    readonly across: number;
    readonly down: number;
    readonly surface: FaceBox;
    readonly turn: SeatTurn;
}

interface LabelRoom {
    readonly right: number;
    readonly top: number;
}

interface FaceSpread {
    readonly labelRoom: LabelRoom;
    readonly viewBox: FaceBox;
}

/**
 * Widen the face's viewport from its art box to the whole body at the same art scale, so nothing drawn past the art
 * box is clipped by it, and measure the face surface's room past the art box's top and right in the art's own frame.
 */
function spreadFaceOverBody(box: FaceBox, art: FaceBox, frame: FaceSpreadFrame): FaceSpread {
    const perAcross = art.width / box.width;
    const perDown = art.height / box.height;
    const { surface } = frame;
    const room = {
        bottom: (surface.top + surface.height - box.top - box.height) * perDown,
        left: (box.left - surface.left) * perAcross,
        right: (surface.left + surface.width - box.left - box.width) * perAcross,
        top: (box.top - surface.top) * perDown,
    };
    return {
        labelRoom: LABEL_ROOM_BY_TURN[frame.turn](room),
        viewBox: {
            height: frame.down * perDown,
            left: art.left - box.left * perAcross,
            top: art.top - box.top * perDown,
            width: frame.across * perAcross,
        },
    };
}

type SurfaceRoom = Readonly<Record<"bottom" | "left" | "right" | "top", number>>;

const LABEL_ROOM_BY_TURN: Readonly<Record<SeatTurn, (room: SurfaceRoom) => LabelRoom>> = {
    0: ({ right, top }) => ({ right, top }),
    180: ({ bottom, left }) => ({ right: left, top: bottom }),
    270: ({ left, top }) => ({ right: top, top: left }),
    90: ({ bottom, right }) => ({ right: bottom, top: right }),
};

interface ScreenSqueeze {
    readonly across: number;
    readonly turned: boolean;
}

interface FaceLabelling {
    readonly labels: WindScript | null;
    readonly room: LabelRoom;
    readonly squeeze?: ScreenSqueeze;
}

const ROUND_ART_SUIT: FaceSuit = "p";

function roundOnScreen(face: TileFace, view: FaceBox, squeeze: ScreenSqueeze | undefined): string {
    if (squeeze === undefined || faceSuit(face) !== ROUND_ART_SUIT) {
        return "";
    }
    if (squeeze.turned) {
        const middle = view.top + view.height / 2;
        return `translate(0 ${middle}) scale(1 ${squeeze.across}) translate(0 ${-middle})`;
    }
    const middle = view.left + view.width / 2;
    return `translate(${middle} 0) scale(${squeeze.across} 1) translate(${-middle} 0)`;
}

function FaceArt(face: TileFace, view: FaceBox, { labels, room, squeeze }: FaceLabelling) {
    const red = face.startsWith("0") ? " tile__name--red" : "";
    const onRedArt = face.startsWith("0") || face === RED_DRAGON;
    const label = labels === null ? null : tileLabel(face, labels);
    const labelMark =
        label === null
            ? nothing
            : svg`<g transform="translate(${view.left + view.width + room.right - FACE_LABEL_INSET.right} ${view.top - room.top + FACE_LABEL_INSET.top})"><text class="tile__label${onRedArt ? " tile__label--on-red-art" : ""}" y="${FACE_LABEL_BASELINE_BELOW_TOP}" aria-hidden="true">${label}</text></g>`;
    return svg`<g class="tile__art"><text class="tile__name${red}" x="150" y="200" aria-hidden="true">${placeholderFace(face)}</text><use href="#tile-${face}" width="${FACE_ART_VIEW.width}" height="${FACE_ART_VIEW.height}" transform="${roundOnScreen(face, view, squeeze)}"/></g>${labelMark}`;
}

function StandingTile(face: TileFace, labels: WindScript | null = pageTileLabels()) {
    const box = standingFaceBox();
    const view = faceArtViewBox(faceSuit(face));
    const spread = spreadFaceOverBody(box, view, {
        across: 1,
        down: STANDING_BODY.height,
        surface: {
            height: STANDING_BODY.footStart - STANDING_BODY.ridge,
            left: 0,
            top: STANDING_BODY.ridge,
            width: 1,
        },
        turn: 0,
    });
    return html`<span class="tile tile--standing" data-tile-kind=${plainFace(face)} ?data-aka=${isRedFive(face)}>${svg`<svg viewBox="0 0 ${BODY_VIEW_WIDTH} ${BODY_VIEW_HEIGHT}" aria-label="${spokenTileName(face)}"><g clip-path="url(#body-standing-outline)"><use href="#body-standing" width="${BODY_VIEW_WIDTH}" height="${BODY_VIEW_HEIGHT}"/><svg class="tile__face" x="0" y="0" width="${BODY_VIEW_WIDTH}" height="${BODY_VIEW_HEIGHT}" viewBox="${viewBoxOf(spread.viewBox)}" preserveAspectRatio="none">${FaceArt(face, view, { labels, room: spread.labelRoom, squeeze: { across: STANDING_BODY.faceForeshortening, turned: false } })}</svg>${Shine(STANDING_SHINE)}<rect class="tile__tint" width="${BODY_VIEW_WIDTH}" height="${BODY_VIEW_HEIGHT}"/></g></svg>`}</span>`;
}

/**
 * Render a face-up tile as a flat card: the face art on the tile's face colour, with no body edge or cast shadow.
 */
function FlatTile(face: TileFace, labels: WindScript | null = pageTileLabels()) {
    const suit = faceSuit(face);
    const view = faceArtViewBox(suit);
    const card = flatCardBox(suit);
    const room = { right: view.left - card.left, top: view.top - card.top };
    return html`<span class="tile tile--flat" ?data-aka=${isRedFive(face)}>${svg`<svg viewBox="${viewBoxOf(card)}" aria-label="${spokenTileName(face)}">${FaceArt(face, view, { labels, room })}</svg>`}</span>`;
}

export {
    FlatTile,
    StandingTile,
    Tile,
    TileBack,
    injectTileBodies,
    injectTileSprite,
    lyingSlotStyle,
};
export type { TileLayout, TileOptions };
