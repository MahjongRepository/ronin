import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";

import { categoryIcon } from "@/achievements/category-icons-ui";
import { catalogueText, t, tParts } from "@/achievements/i18n";
import {
    TIER_NAMES,
    barTemplate,
    coinTemplate,
    earnedPlate,
    entryPlate,
    newMark,
    platesTemplate,
    seriesPlate,
    singlePlate,
} from "@/achievements/plates-ui";
import {
    type Achievements,
    type AchievementsState,
    type Group,
    type Tally,
    categoryAddress,
    closestToUnlock,
    earnedOfTier,
    groupTally,
    hasNew,
    newGrades,
} from "@/achievements/state";
import { renderAchievementsLoading } from "@/app/achievements-loading";
import { pageFailedView } from "@/app/page-failed";

const NEW_SHOWN = 6;
const CLOSEST_SHOWN = 6;

interface Category {
    readonly id: number | null;
    readonly isNew: boolean;
    readonly name: string;
    readonly tally: Tally;
}

function guestWarning(): TemplateResult {
    const next = new URLSearchParams({ next: window.location.pathname });
    const register = html`<a href="/register?${next.toString()}">${t("achievements.guest_register_link")}</a>`;
    return html`<div class="lobby-alert warning" role="status">
        <p>${t("achievements.guest_title")}</p>
        <p>${tParts("achievements.guest_hint", { register })}</p>
    </div>`;
}

function medalsTemplate(achievements: Achievements): TemplateResult {
    return html`<ul class="achievements-medals">
        ${(["gold", "silver", "bronze"] as const).map(
            (tier) => html`<li data-tier=${tier}>
                ${coinTemplate()}
                <b>${formatNumber(earnedOfTier(achievements, tier).length)}</b> ${t(TIER_NAMES[tier])}
            </li>`,
        )}
    </ul>`;
}

function bannerTemplate(achievements: Achievements): TemplateResult {
    const { total, unlocked } = achievements;
    return html`<header class="achievements-banner">
        <h2>${t("achievements.title")}</h2>
        <span class="lobby-table-count">${t("achievements.total", { total, unlocked })}</span>
        ${medalsTemplate(achievements)} ${barTemplate(unlocked, total)}
    </header>`;
}

function categoryLink(category: Category, selected: number | null): TemplateResult {
    const { total, unlocked } = category.tally;
    return html`<li>
        <a
            class="achievements-category"
            href=${categoryAddress(category.id)}
            aria-current=${category.id === selected ? "page" : nothing}
        >
            ${categoryIcon(category.id)}
            <span class="achievements-category-name">${category.name}${newMark(category.isNew)}</span>
            ${barTemplate(unlocked, total)}
            <span class="achievement-count">${formatNumber(unlocked)} / ${formatNumber(total)}</span>
        </a>
    </li>`;
}

function categoriesTemplate(achievements: Achievements, selected: number | null): TemplateResult {
    const summary: Category = {
        id: null,
        isNew: false,
        name: t("achievements.summary"),
        tally: achievements,
    };
    const categories = achievements.groups.map((group) => ({
        id: group.id,
        isNew: hasNew(group),
        name: catalogueText("group", group.id),
        tally: groupTally(group),
    }));
    return html`<nav class="achievements-categories" aria-label=${t("achievements.categories")}>
        <ul>
            ${[summary, ...categories].map((category) => categoryLink(category, selected))}
        </ul>
    </nav>`;
}

function shelfTemplate(
    title: string,
    count: number | null,
    plates: readonly TemplateResult[],
): TemplateResult | typeof nothing {
    return plates.length === 0
        ? nothing
        : html`<section class="achievements-shelf">
              <h3>
                  ${title}
                  ${
                      count === null
                          ? nothing
                          : html`<span class="lobby-table-count">${formatNumber(count)}</span>`
                  }
              </h3>
              ${platesTemplate(plates)}
          </section>`;
}

function summaryTemplate(achievements: Achievements): TemplateResult {
    const fresh = newGrades(achievements);
    const gold = earnedOfTier(achievements, "gold");
    return html`${shelfTemplate(
        t("achievements.new"),
        fresh.length,
        fresh.slice(0, NEW_SHOWN).map((grade) => earnedPlate(achievements, grade)),
    )}
    ${shelfTemplate(
        t("achievements.almost_there"),
        null,
        closestToUnlock(achievements, CLOSEST_SHOWN).map((entry) =>
            entryPlate(achievements, entry),
        ),
    )}
    ${shelfTemplate(
        t("achievements.gold"),
        gold.length,
        gold.map((grade) => earnedPlate(achievements, grade)),
    )}`;
}

function groupShelf(achievements: Achievements, group: Group): TemplateResult | typeof nothing {
    return shelfTemplate(catalogueText("group", group.id), null, [
        ...group.series.map(seriesPlate),
        ...group.singles.map((single) => singlePlate(achievements, single)),
    ]);
}

function guestSummaryTemplate(achievements: Achievements): TemplateResult {
    return html`${achievements.groups.map((group) => groupShelf(achievements, group))}`;
}

function categoryTemplate(achievements: Achievements, group: Group): TemplateResult {
    return html`<a class="achievements-back" href=${categoryAddress(null)}
            >${t("achievements.back")}</a
        >
        ${groupShelf(achievements, group)}`;
}

function achievementsTemplate(achievements: Achievements, category: number | null): TemplateResult {
    const group = achievements.groups.find(({ id }) => id === category);
    const selected = group?.id ?? null;
    const summary = achievements.isGuest ? guestSummaryTemplate : summaryTemplate;
    return html`<section
        class="lobby-section achievements-page"
        data-view=${group === undefined ? "summary" : "category"}
    >
        ${achievements.isGuest ? guestWarning() : nothing} ${bannerTemplate(achievements)}
        <div class="achievements-layout">
            ${categoriesTemplate(achievements, selected)}
            <div class="achievements-content">
                ${keyed(
                    selected,
                    group === undefined
                        ? summary(achievements)
                        : categoryTemplate(achievements, group),
                )}
            </div>
        </div>
    </section>`;
}

export function renderAchievements(host: HTMLElement, state: AchievementsState): void {
    const { achievements, category, isFailed } = state;
    if (achievements === null && !isFailed) {
        renderAchievementsLoading(host);
        return;
    }
    document.title = t("page.title.with_page", { page: t("achievements.title") });
    render(
        achievements === null ? pageFailedView() : achievementsTemplate(achievements, category),
        host,
    );
}
