import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";

import { categoryIcon } from "@/achievements/category-icons-ui";
import { catalogueText, t, tParts } from "@/achievements/i18n";
import {
    barTemplate,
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
    bestEarned,
    categoryAddress,
    closestToUnlock,
    earnedOfTier,
    groupTally,
    hasNew,
    newGrades,
} from "@/achievements/state";
import { achievementsFrame, renderAchievementsLoading } from "@/app/achievements-loading";
import { pageFailedView } from "@/app/page-failed";
import { medalsTemplate } from "@/medals-ui";
import { playerNotFoundTemplate } from "@/stats/ui";

const NEW_SHOWN = 6;
const CLOSEST_SHOWN = 6;
const BEST_SHOWN = 6;
const VISITS_GROUP = 5;

interface Place {
    readonly path: string;
    readonly selected: number | null;
}

interface Category {
    readonly about: string | null;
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

function bannerTemplate(achievements: Achievements): TemplateResult {
    const { total, unlocked } = achievements;
    return html`<header class="achievements-banner">
        <h2>${t("achievements.title")}</h2>
        <span class="lobby-table-count">${t("achievements.total", { total, unlocked })}</span>
        ${medalsTemplate(achievements.medals)} ${barTemplate(unlocked, total)}
    </header>`;
}

function categoryLink(category: Category, { path, selected }: Place): TemplateResult {
    const { total, unlocked } = category.tally;
    return html`<li>
        <a
            class="achievements-category"
            href=${categoryAddress(path, category.id)}
            aria-current=${category.id === selected ? "page" : nothing}
        >
            ${categoryIcon(category.id)}
            <span class="achievements-category-name">${category.name}${newMark(category.isNew)}</span>
            ${
                category.about === null
                    ? nothing
                    : html`<span class="achievements-category-about">${category.about}</span>`
            }
            ${barTemplate(unlocked, total)}
            <span class="achievement-count">${formatNumber(unlocked)} / ${formatNumber(total)}</span>
        </a>
    </li>`;
}

function categoriesTemplate(achievements: Achievements, place: Place): TemplateResult {
    const summary: Category = {
        about: null,
        id: null,
        isNew: false,
        name: t("achievements.summary"),
        tally: achievements,
    };
    const categories = achievements.groups.map((group) => ({
        about: catalogueText("group_about", group.id),
        id: group.id,
        isNew: hasNew(group),
        name: catalogueText("group", group.id),
        tally: groupTally(group),
    }));
    return html`<nav class="achievements-categories" aria-label=${t("achievements.categories")}>
        <ul>
            ${[summary, ...categories].map((category) => categoryLink(category, place))}
        </ul>
    </nav>`;
}

function shelfTemplate(
    title: string,
    note: string | null,
    plates: readonly TemplateResult[],
    remarks: readonly string[] = [],
): TemplateResult | typeof nothing {
    return plates.length === 0
        ? nothing
        : html`<section class="achievements-shelf">
              <h3>
                  ${title}
                  ${note === null ? nothing : html`<span class="lobby-table-count">${note}</span>`}
              </h3>
              ${remarks.map((remark) => html`<p class="achievements-shelf-remark">${remark}</p>`)}
              ${platesTemplate(plates)}
          </section>`;
}

function playerSummaryTemplate(achievements: Achievements): TemplateResult {
    return achievements.unlocked === 0
        ? html`<p class="lobby-muted">${t("achievements.none")}</p>`
        : html`${shelfTemplate(
              t("achievements.best"),
              null,
              bestEarned(achievements, BEST_SHOWN).map((grade) => earnedPlate(achievements, grade)),
          )}`;
}

function ownSummaryTemplate(achievements: Achievements): TemplateResult {
    const fresh = newGrades(achievements);
    const gold = earnedOfTier(achievements, "gold");
    return html`${shelfTemplate(
        t("achievements.new"),
        formatNumber(fresh.length),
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
        formatNumber(gold.length),
        gold.map((grade) => earnedPlate(achievements, grade)),
    )}`;
}

function groupShelf(achievements: Achievements, group: Group): TemplateResult | typeof nothing {
    const isHiddenFromOthers = group.isPrivate && !achievements.isGuest;
    const remarks = [
        ...(isHiddenFromOthers ? [t("achievements.private_category")] : []),
        ...(group.id === VISITS_GROUP ? [t("achievements.visit_day")] : []),
    ];
    return shelfTemplate(
        catalogueText("group", group.id),
        catalogueText("group_about", group.id),
        [
            ...group.series.map(seriesPlate),
            ...group.singles.map((single) => singlePlate(achievements, single)),
        ],
        remarks,
    );
}

function guestSummaryTemplate(achievements: Achievements): TemplateResult {
    return html`${achievements.groups.map((group) => groupShelf(achievements, group))}`;
}

function summaryTemplate(achievements: Achievements): TemplateResult {
    if (achievements.isGuest) {
        return guestSummaryTemplate(achievements);
    }
    return achievements.isOwn
        ? ownSummaryTemplate(achievements)
        : playerSummaryTemplate(achievements);
}

function categoryTemplate(achievements: Achievements, group: Group, path: string): TemplateResult {
    return html`<a class="achievements-back" href=${categoryAddress(path, null)}
            >${t("achievements.back")}</a
        >
        ${groupShelf(achievements, group)}`;
}

function achievementsTemplate(
    achievements: Achievements,
    { category, path }: AchievementsState,
): TemplateResult {
    const group = achievements.groups.find(({ id }) => id === category);
    const selected = group?.id ?? null;
    return html`<section
        class="lobby-section achievements-page"
        data-view=${group === undefined ? "summary" : "category"}
    >
        ${achievements.isGuest ? guestWarning() : nothing} ${bannerTemplate(achievements)}
        <div class="achievements-layout">
            ${categoriesTemplate(achievements, { path, selected })}
            <div class="achievements-content">
                ${keyed(
                    selected,
                    group === undefined
                        ? summaryTemplate(achievements)
                        : categoryTemplate(achievements, group, path),
                )}
            </div>
        </div>
    </section>`;
}

function pageTitle({ isGuest, isOwn, username }: Achievements): string {
    const title = t("achievements.title");
    return isGuest || isOwn ? title : `${username} · ${title}`;
}

export function renderAchievements(host: HTMLElement, state: AchievementsState): void {
    const { achievements } = state;
    if (state.isFailed) {
        render(pageFailedView(), host);
        return;
    }
    if (state.isNotFound) {
        render(achievementsFrame(null, false, playerNotFoundTemplate()), host);
        return;
    }
    if (achievements === null) {
        renderAchievementsLoading(host, state.username);
        return;
    }
    document.title = t("page.title.with_page", { page: pageTitle(achievements) });
    const { isGuest, isOwn, username } = achievements;
    render(
        achievementsFrame(
            isGuest ? null : username,
            isOwn,
            achievementsTemplate(achievements, state),
        ),
        host,
    );
}
