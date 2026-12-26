import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing } from "lit-html";

import { COIN_DISC, COIN_HOLE } from "@/coin-shape";
import { type MessageKey, t } from "@/i18n";
import { type Medals, TIERS, type Tier } from "@/medals";

const TIER_NAMES: Readonly<Record<Tier, MessageKey>> = {
    bronze: "tier.bronze",
    gold: "tier.gold",
    silver: "tier.silver",
};

export function tierName(tier: Tier): string {
    return t(TIER_NAMES[tier]);
}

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

export function medalsTemplate(medals: Medals | null): TemplateResult {
    return html`<span class="achievements-medals">
        ${
            medals === null
                ? nothing
                : TIERS.toReversed().map(
                      (tier) => html`<span data-tier=${tier}>
                          ${coinTemplate()}
                          <b>${formatNumber(medals[tier])}</b> ${tierName(tier)}
                      </span>`,
                  )
        }
    </span>`;
}
