import { type TemplateResult, html } from "lit-html";

export const COIN_DISC = "M24 1a23 23 0 1 0 0 46a23 23 0 1 0 0-46z";

export const COIN_HOLE = "M17 17h14v14h-14z";

export function coinTemplate(): TemplateResult {
    return html`<svg class="achievement-coin" viewBox="0 0 48 48" aria-hidden="true">
        <g transform="rotate(-10 24 24)">
            <path class="achievement-coin-face" fill-rule="evenodd" d=${COIN_DISC + COIN_HOLE} />
            <path
                class="achievement-coin-relief"
                d="M24 6a18 18 0 1 0 0 36a18 18 0 1 0 0-36zM15.5 15.5h17v17h-17z"
            />
            <circle class="achievement-coin-rim" cx="24" cy="24" r="22" />
        </g>
    </svg>`;
}
