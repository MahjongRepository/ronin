import { coinTemplate } from "@ronin/shared/achievement-coin";
import { achievementName } from "@ronin/shared/achievement-names/index";
import { type TemplateResult, html, nothing } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import {
    type AchievementTier,
    type GameEndAchievement,
    namedAchievements,
} from "@/entities/table/lib/game-end-achievements";
import { type MessageKey, formatNumber, t } from "@/shared/i18n";

const STACKED_COINS = 3;

const TIER_NAMES: Readonly<Record<AchievementTier, MessageKey>> = {
    bronze: "game.summary.tier_bronze",
    gold: "game.summary.tier_gold",
    silver: "game.summary.tier_silver",
};

function turn(index: number): ReturnType<typeof styleMap> {
    return styleMap({ "--unlock-turn": String(index) });
}

function CoinStack(achievements: readonly GameEndAchievement[]): TemplateResult {
    return html`<span class="unlocks__stack">${achievements
        .slice(0, STACKED_COINS)
        .map(
            ({ tier }) =>
                html`<span class="unlocks__coin" data-tier=${tier}>${coinTemplate()}</span>`,
        )}</span>`;
}

function NamedUnlock({ id, tier }: GameEndAchievement, index: number): TemplateResult {
    return html`<li class="unlocks__item" data-tier=${tier} style=${turn(index)}>
        <span class="unlocks__coin">${coinTemplate()}</span>
        <span class="unlocks__name">${achievementName(id)}</span>
        <span class="unlocks__tier">${t(TIER_NAMES[tier])}</span>
    </li>`;
}

function RestUnlocks(rest: readonly GameEndAchievement[]): TemplateResult {
    return html`${CoinStack(rest)}
        <span class="unlocks__name">${t("game.summary.achievements_more", { number: formatNumber(rest.length) })}</span>`;
}

/** The column's last line: how many more there are than the rows name, and the way to them all. */
function LastLine(
    rest: readonly GameEndAchievement[],
    allHref: string,
    index: number,
): TemplateResult {
    return html`<div class="unlocks__item unlocks__item--last" style=${turn(index)}>
        ${rest.length === 0 ? nothing : RestUnlocks(rest)}
        <a class="unlocks__all" href=${allHref} aria-label=${t("game.summary.achievements_all_label")}
            ><span class="unlocks__all-label">${t("game.summary.achievements_all")}</span
            ><span class="unlocks__all-arrow" aria-hidden="true">&rsaquo;</span></a
        >
    </div>`;
}

/** What the game unlocked for the player, with the way to the page of all their achievements. */
export interface GameEndUnlocks {
    readonly unlocked: readonly GameEndAchievement[];
    readonly allHref: string;
}

export function GameEndAchievements({
    allHref,
    unlocked,
}: GameEndUnlocks): TemplateResult | typeof nothing {
    if (unlocked.length === 0) {
        return nothing;
    }
    const { named, rest } = namedAchievements(unlocked);
    const heading =
        unlocked.length === 1
            ? t("game.summary.achievement")
            : html`${t("game.summary.achievements")} <span class="unlocks__count">${formatNumber(unlocked.length)}</span>`;
    return html`<section class="unlocks">
        <h3 class="unlocks__title">${heading}</h3>
        <ul class="unlocks__list">
            ${named.map(NamedUnlock)}
        </ul>
        ${LastLine(rest, allHref, named.length)}
    </section>`;
}
