import { html, nothing, svg } from "lit-html";

import {
    FACE_ART_VIEW,
    type FaceBox,
    type FaceSuit,
    faceArtViewBox,
    flatCardBox,
} from "./tile-art";
import { type TileFace, plainFace, spokenTileName } from "./tile-faces";
import { pageTileLabels, tileLabel } from "./tile-labels";
import { type WindScript } from "./winds";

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

export function isRedFive(face: TileFace): boolean {
    return face.startsWith("0");
}

function placeholderFace(face: TileFace): string {
    return HONOR_GLYPHS[face] ?? plainFace(face);
}

const FACE_LABEL_INSET = { right: 19, top: 36 } as const;
const FACE_LABEL_BASELINE_BELOW_TOP = 92;
const SUITS_BUT_HONORS: readonly FaceSuit[] = ["m", "p", "s"];

export function faceSuit(face: TileFace): FaceSuit {
    return SUITS_BUT_HONORS.find((suit) => face.endsWith(suit)) ?? "z";
}

export function viewBoxOf({ height, left, top, width }: FaceBox): string {
    return [left, top, width, height]
        .map((length) => Math.round(length * 10_000) / 10_000)
        .join(" ");
}

export interface LabelRoom {
    readonly right: number;
    readonly top: number;
}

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

export function FaceArt(face: TileFace, view: FaceBox, { labels, room, squeeze }: FaceLabelling) {
    const red = face.startsWith("0") ? " tile__name--red" : "";
    const onRedArt = face.startsWith("0") || face === RED_DRAGON;
    const label = labels === null ? null : tileLabel(face, labels);
    const labelMark =
        label === null
            ? nothing
            : svg`<g transform="translate(${view.left + view.width + room.right - FACE_LABEL_INSET.right} ${view.top - room.top + FACE_LABEL_INSET.top})"><text class="tile__label${onRedArt ? " tile__label--on-red-art" : ""}" y="${FACE_LABEL_BASELINE_BELOW_TOP}" aria-hidden="true">${label}</text></g>`;
    return svg`<g class="tile__art"><text class="tile__name${red}" x="150" y="200" aria-hidden="true">${placeholderFace(face)}</text><use href="#tile-${face}" width="${FACE_ART_VIEW.width}" height="${FACE_ART_VIEW.height}" transform="${roundOnScreen(face, view, squeeze)}"/></g>${labelMark}`;
}

/**
 * Render a face-up tile as a flat card: the face art on the tile's face colour, with no body edge or cast shadow.
 */
export function FlatTile(face: TileFace, labels: WindScript | null = pageTileLabels()) {
    const suit = faceSuit(face);
    const view = faceArtViewBox(suit);
    const card = flatCardBox(suit);
    const room = { right: view.left - card.left, top: view.top - card.top };
    return html`<span class="tile tile--flat" ?data-aka=${isRedFive(face)}>${svg`<svg viewBox="${viewBoxOf(card)}" aria-label="${spokenTileName(face)}">${FaceArt(face, view, { labels, room })}</svg>`}</span>`;
}
