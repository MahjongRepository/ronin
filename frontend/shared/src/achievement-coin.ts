import { type TemplateResult, html } from "lit-html";

export const COIN_DISC = "M24 1a23 23 0 1 0 0 46a23 23 0 1 0 0-46z";

export const COIN_HOLE = "M17 17h14v14h-14z";

const SIDE_HOLES =
    "M8 24a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0zM34.5 24a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0z";

const END_HOLES =
    "M21.25 10.75a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0zM21.25 37.25a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0z";

const TIER_HOLES = {
    bronze: "",
    gold: SIDE_HOLES + END_HOLES,
    silver: SIDE_HOLES,
} as const;

/** The holes around the square tell the tiers apart without their colours; a coin not earned yet has none. */
export function coinTemplate(tier: keyof typeof TIER_HOLES | null): TemplateResult {
    const holes = tier === null ? "" : TIER_HOLES[tier];
    return html`<svg class="achievement-coin" viewBox="0 0 48 48" aria-hidden="true">
        <g transform="rotate(-10 24 24)">
            <path class="achievement-coin-face" fill-rule="evenodd" d=${COIN_DISC + COIN_HOLE + holes} />
            <path
                class="achievement-coin-relief"
                d="M24 6a18 18 0 1 0 0 36a18 18 0 1 0 0-36zM15.5 15.5h17v17h-17z"
            />
            <circle class="achievement-coin-rim" cx="24" cy="24" r="22" />
        </g>
    </svg>`;
}
