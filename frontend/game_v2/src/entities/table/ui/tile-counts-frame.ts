import { type TemplateResult, html, svg } from "lit-html";

type Tone = "light" | "mid" | "shade";

interface Petal {
    readonly blade: string;
    readonly lip?: string;
    readonly turn: number;
    readonly reach: number;
    readonly spread: number;
    readonly tone: Tone;
}

const OPEN =
    "M0-4C-5-10-21-20-23-33C-24-42-17-50-9-54L-1-41L8-55C17-51 23-43 22-34C21-21 6-12 0-4Z";
const CUPPED =
    "M0-4C-9-12-20-22-19-34C-18-44-11-50-4-53L2-41L10-51C17-47 18-38 17-30C14-19 5-11 0-4Z";
const FOLDED =
    "M0-5C-8-10-24-18-24-31C-24-40-18-46-10-47C3-49 15-46 21-39C24-33 21-22 12-14C8-10 3-8 0-5Z";
const FOLDED_LIP = "M-10-47C3-49 15-46 21-39C22-36 22-33 21-30C13-39 1-39-10-47Z";
const VEINS = "M0-13C-1-20-1-28 0-36M-2-14C-5-19-10-24-12-32M2-14C5-19 9-24 11-32";
const STAMENS = "M0 0L-3-15M0 0L11-11M0 0L14 6M0 0L-2 15M0 0L-14 5";
const ANTHERS: readonly (readonly [number, number])[] = [
    [-3, -16],
    [12, -12],
    [15, 7],
    [-2, 16],
    [-15, 5],
];
const TWIG = "M-18 20C-33 46-31 78-45 106";
const BUD = "M0 4C-10 0-15-10-12-20C-10-28-4-33 1-36C9-30 14-24 14-15C14-6 8 2 0 4Z";
const BUD_FOLD = "M1-36C-3-24-3-10 4 2M1-36C7-28 10-18 9-6";
const CALYX = "M-11-5C-8 1-6 6-1 12C3 6 8 2 12-3C8-2 5-4 3-7C1-4-2-3-4-6C-6-3-8-3-11-5Z";

const FULL_BLOOM: readonly Petal[] = [
    { blade: OPEN, reach: 0.96, spread: 0.9, tone: "shade", turn: 144 },
    { blade: FOLDED, lip: FOLDED_LIP, reach: 0.98, spread: 0.86, tone: "mid", turn: 75 },
    { blade: CUPPED, reach: 1, spread: 1, tone: "mid", turn: 214 },
    { blade: OPEN, reach: 1.04, spread: 0.9, tone: "light", turn: 4 },
    { blade: OPEN, reach: 1, spread: 0.94, tone: "light", turn: -71 },
];

const LEANING_BLOOM: readonly Petal[] = [
    { blade: CUPPED, reach: 0.88, spread: 1, tone: "shade", turn: 164 },
    { blade: OPEN, reach: 0.92, spread: 0.84, tone: "shade", turn: 98 },
    { blade: CUPPED, reach: 0.95, spread: 0.96, tone: "mid", turn: 234 },
    { blade: FOLDED, lip: FOLDED_LIP, reach: 1.04, spread: 0.84, tone: "light", turn: -58 },
    { blade: OPEN, reach: 1.1, spread: 0.9, tone: "light", turn: 22 },
];

function Bloom(petals: readonly Petal[], place: string): TemplateResult {
    return svg`<g transform="${place}">
        ${petals.map(({ blade, turn, reach, spread }) => svg`<path class="board-tile-counts__rim" transform="rotate(${turn}) scale(${spread} ${reach})" d="${blade}"/>`)}
        ${petals.map(
            ({
                blade,
                lip,
                turn,
                reach,
                spread,
                tone,
            }) => svg`<g transform="rotate(${turn}) scale(${spread} ${reach})">
                <path class="board-tile-counts__petal" fill="url(#gilt-${tone})" d="${blade}"/>
                <path class="board-tile-counts__vein" d="${VEINS}"/>
                ${lip === undefined ? "" : svg`<path class="board-tile-counts__petal" fill="url(#gilt-light)" d="${lip}"/>`}
            </g>`,
        )}
        <circle class="board-tile-counts__cup" r="11"/>
        <path class="board-tile-counts__stamen" d="${STAMENS}"/>
        ${ANTHERS.map(([across, down]) => svg`<circle class="board-tile-counts__anther" cx="${across}" cy="${down}" r="2.4"/>`)}
        <circle class="board-tile-counts__heart" r="5"/>
    </g>`;
}

function Bud(): TemplateResult {
    return svg`<path class="board-tile-counts__twig-rim" d="${TWIG}"/>
        <path class="board-tile-counts__twig" d="${TWIG}"/>
        <g transform="translate(-46 112) rotate(-158) scale(1.25)">
            <path class="board-tile-counts__rim" d="${BUD}"/>
            <path class="board-tile-counts__petal" fill="url(#gilt-mid)" d="${BUD}"/>
            <path class="board-tile-counts__vein" d="${BUD_FOLD}"/>
            <path class="board-tile-counts__calyx" d="${CALYX}"/>
        </g>`;
}

function Gilt(tone: Tone, from: Tone, to: Tone): TemplateResult {
    return svg`<linearGradient id="gilt-${tone}" gradientUnits="userSpaceOnUse" x1="0" y1="-5" x2="0" y2="-52">
        <stop class="board-tile-counts__gilt-${from}" offset="0"/>
        <stop class="board-tile-counts__gilt-${to}" offset="0.85"/>
    </linearGradient>`;
}

export function TileCountsFrame(): TemplateResult {
    return html`<div class="board-tile-counts__frame" aria-hidden="true">
        <svg class="board-tile-counts__spray" viewBox="0 0 100 100">
            <defs>${Gilt("light", "mid", "light")}${Gilt("mid", "shade", "light")}${Gilt("shade", "shade", "mid")}</defs>
            ${Bud()}
            ${Bloom(LEANING_BLOOM, "translate(120 -16) rotate(20) scale(1 0.9)")}
            ${Bloom(FULL_BLOOM, "translate(-12 -26) rotate(-8) scale(1.62)")}
        </svg>
        <svg class="board-tile-counts__spray board-tile-counts__spray--trail" viewBox="0 0 100 100">
            ${Bloom(LEANING_BLOOM, "translate(16 -46) rotate(128) scale(1.24)")}
        </svg>
    </div>`;
}
