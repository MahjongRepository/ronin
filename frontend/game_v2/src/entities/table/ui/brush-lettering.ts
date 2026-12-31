import { type TemplateResult, html, svg } from "lit-html";

import { BRUSH_STROKES, type BrushCharacter } from "./brush-strokes";

const CHARACTER_SIZE = 1000;
const BASELINE = 860;

interface LetteringLayout {
    readonly direction: "row" | "column";
    readonly gap: number;
}

export function BrushLettering(
    characters: readonly BrushCharacter[],
    className: string,
    { direction, gap }: LetteringLayout,
): TemplateResult {
    const step = CHARACTER_SIZE + gap;
    const length = characters.length * step - gap;
    const isRow = direction === "row";
    const viewBox = isRow ? `0 0 ${length} ${CHARACTER_SIZE}` : `0 0 ${CHARACTER_SIZE} ${length}`;
    return html`<svg class=${className} viewBox=${viewBox} aria-hidden="true">
        ${characters.map((character, index) => {
            const offset = index * step;
            const [left, baseline] = isRow ? [offset, BASELINE] : [0, offset + BASELINE];
            return svg`<path transform="translate(${left} ${baseline})" d=${BRUSH_STROKES[character]}></path>`;
        })}
    </svg>`;
}
