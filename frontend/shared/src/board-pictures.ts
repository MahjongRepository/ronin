import { type TemplateResult, html, nothing, svg } from "lit-html";

import { type TablePattern } from "./table-pattern";
import { followTileSet } from "./tile-set-following";
import { TILE_SET_PREVIEWS } from "./tile-set-previews";
import { WIND_LETTERS, type WindScript } from "./winds";

const DORA_TILES = ["face", "back", "back", "back", "back"] as const;
const PETAL_SIZE = 3.6;
const PETAL_CORNERS = [
    [PETAL_SIZE, PETAL_SIZE],
    [PETAL_SIZE, -PETAL_SIZE],
    [-PETAL_SIZE, PETAL_SIZE],
    [-PETAL_SIZE, -PETAL_SIZE],
] as const;
const RIVER_TURNS = [-5, 3, -2, 6, 4, -6, 5] as const;
const FLOWER_CENTRES = [
    [12.5, 11.5],
    [41.5, 11.5],
    [12.5, 28.5],
    [41.5, 28.5],
] as const;
const PREVIEW_FIVE_LEFT = 648;
const PREVIEW_EAST_LEFT = 972;

function doraTiles(left: number, top: number): TemplateResult[] {
    return DORA_TILES.map(
        (side, index) =>
            svg`<rect class="board-picture__${side}" x=${left + index * 4.8} y=${top} width="4.4" height="6.4" rx="0.5" />`,
    );
}

export function CompassDoraPicture(inside: boolean): TemplateResult {
    return html`<svg class="board-picture" viewBox="0 0 64 40" aria-hidden="true">
        <rect class="board-picture__felt" width="64" height="40" rx="3" />
        <rect class="board-picture__compass" x="17" y="10" width="30" height="20" rx="1.5" />
        ${inside ? doraTiles(20.2, 16.8) : doraTiles(2, 2)}
    </svg>`;
}

export function KitaByPlatePicture(byPlate: boolean): TemplateResult {
    const norths = byPlate ? [5, 9.8] : [58];
    return html`<svg class="board-picture" viewBox="0 0 64 40" aria-hidden="true">
        <rect class="board-picture__felt" width="64" height="40" rx="3" />
        <rect class="board-picture__compass" x="20" y="6" width="24" height="15" rx="1.5" />
        <rect class="board-picture__compass" x="5" y="24" width="12" height="4.4" rx="1" />
        ${Array.from({ length: 9 }, (_tile, index) => svg`<rect class="board-picture__back" x=${8 + index * 4.8} y="32" width="4.4" height="6.4" rx="0.5" />`)}
        ${norths.map((left) => svg`<rect class="board-picture__face" x=${left} y=${byPlate ? 16.8 : 32} width="4.4" height="6.4" rx="0.5" />`)}
    </svg>`;
}

export function UnevenDiscardsPicture(uneven: boolean): TemplateResult {
    return html`<svg class="board-picture" viewBox="0 0 64 40" aria-hidden="true">
        <rect class="board-picture__felt" width="64" height="40" rx="3" />
        ${RIVER_TURNS.map((turn, index) => {
            const left = 13 + (index % 4) * 10;
            const top = index < 4 ? 6 : 20.5;
            return svg`<rect class="board-picture__face" x=${left} y=${top} width="9" height="13" rx="0.9" transform="rotate(${uneven ? turn : 0} ${left + 4.5} ${top + 6.5})" />`;
        })}
    </svg>`;
}

function flower(centreX: number, centreY: number): TemplateResult {
    const radii = `${PETAL_SIZE} ${PETAL_SIZE}`;
    const petals = PETAL_CORNERS.map(
        ([across, down]) =>
            `M${centreX} ${centreY}a${radii} 0 0 1 ${across} ${down}a${radii} 0 0 1 ${-across} ${-down}`,
    );
    return svg`<path class="board-picture__ink" d=${petals.join("")} />`;
}

function patternMarks(pattern: TablePattern): TemplateResult | TemplateResult[] | typeof nothing {
    if (pattern === "seats") {
        return svg`<path class="board-picture__zone-end" d="M0 0H54L33.7 14.7H20.3Z" />
            <path class="board-picture__zone-side" d="M0 0L20.3 14.7V24.5L4.9 34.3H0ZM54 0L33.7 14.7V24.5L49.1 34.3H54Z" />`;
    }
    return pattern === "flowers"
        ? FLOWER_CENTRES.map(([centreX, centreY]) => flower(centreX, centreY))
        : nothing;
}

export function TablePatternPicture(pattern: TablePattern): TemplateResult {
    return html`<svg class="board-picture board-picture--table" viewBox="0 0 54 40" aria-hidden="true">
        <rect class="board-picture__felt" width="54" height="40" />
        ${patternMarks(pattern)}
        <rect class="board-picture__compass" x="20.3" y="14.7" width="13.4" height="9.8" rx="0.5" />
    </svg>`;
}

function cornerLabel(tileLeft: number, label: string | undefined): TemplateResult {
    return svg`<text
        class="board-picture__label"
        transform="translate(${tileLeft + 30} 40) scale(0.8)"
        x="318.5"
        y="78"
        font-size="125"
        stroke-width="20"
        text-anchor="end"
    >${label}</text>`;
}

export function TileLabelsPicture(labels: boolean, script: WindScript): TemplateResult {
    const east = script === "kanji" ? undefined : WIND_LETTERS[script][0];
    return html`<svg class="board-picture board-picture--tiles" viewBox="${PREVIEW_FIVE_LEFT} 0 624 400" aria-hidden="true">
        <image href=${followTileSet((chosen) => TILE_SET_PREVIEWS[chosen])} width="1272" height="400" />
        ${labels ? [cornerLabel(PREVIEW_FIVE_LEFT, "5"), cornerLabel(PREVIEW_EAST_LEFT, east)] : nothing}
    </svg>`;
}
