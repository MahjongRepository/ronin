import { coinTemplate } from "@ronin/shared/achievement-coin";
import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing } from "lit-html";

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

export function medalsTemplate(medals: Medals | null): TemplateResult {
    return html`<span class="achievements-medals">
        ${
            medals === null
                ? nothing
                : TIERS.toReversed().map(
                      (tier) => html`<span data-tier=${tier}>
                          ${coinTemplate(tier)}
                          <b>${formatNumber(medals[tier])}</b> ${tierName(tier)}
                      </span>`,
                  )
        }
    </span>`;
}
