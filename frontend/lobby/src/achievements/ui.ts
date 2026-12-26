import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { type MessageKey, catalogueText, t, tParts } from "@/achievements/i18n";
import {
    type Achievements,
    type AchievementsState,
    type Grade,
    type Group,
    type Series,
    type Single,
    type Tier,
    hasNewGrade,
    latestUnlockedGrade,
    nextOrLastGrade,
} from "@/achievements/state";
import { pageFailedView } from "@/app/page-failed";
import { listLoadingTemplate } from "@/list-loading";

const LOADING_ROWS = 8;

const TIER_NAMES: Readonly<Record<Tier, MessageKey>> = {
    bronze: "tier.bronze",
    gold: "tier.gold",
    silver: "tier.silver",
};

function progressText(value: number, target: number): string {
    return `${formatNumber(value)} / ${formatNumber(target)}`;
}

function pip({ tier, unlocked }: Grade): TemplateResult {
    return html`<span
        class="achievement-pip achievement-pip--${tier}"
        data-unlocked=${unlocked ? "true" : "false"}
        aria-hidden="true"
    ></span>`;
}

function newMark(isNew: boolean): TemplateResult | typeof nothing {
    return isNew
        ? html`<span class="achievement-new"
              ><span class="lobby-visually-hidden">${t("achievements.new")}</span></span
          >`
        : nothing;
}

function unlockedText(unlocked: boolean): TemplateResult | typeof nothing {
    return unlocked
        ? html`<span class="lobby-visually-hidden">${t("achievements.unlocked")}</span>`
        : nothing;
}

function gradeTemplate(grade: Grade): TemplateResult {
    return html`<li data-unlocked=${grade.unlocked ? "true" : "false"}>
        ${pip(grade)}
        <span class="achievement-name">${catalogueText("name", grade.id)}${newMark(grade.isNew)}</span>
        <span class="achievement-condition">${catalogueText("condition", grade.id)}</span>
        <span class="achievement-tier">${t(TIER_NAMES[grade.tier])}${unlockedText(grade.unlocked)}</span>
    </li>`;
}

function seriesTemplate(series: Series): TemplateResult {
    const latest = latestUnlockedGrade(series);
    const next = nextOrLastGrade(series);
    const name =
        latest === null ? catalogueText("series", series.id) : catalogueText("name", latest.id);
    const filled = `${String(Math.min(series.value / next.target, 1) * 100)}%`;
    return html`<details class="achievement-series">
        <summary data-unlocked=${latest === null ? "false" : "true"}>
            <span class="achievement-name">${name}${newMark(hasNewGrade(series))}</span>
            <span class="achievement-condition">${catalogueText("condition", next.id)}</span>
            <span class="achievement-bar" aria-hidden="true"
                ><span class="achievement-bar-fill" style=${styleMap({ width: filled })}></span
            ></span>
            <span class="achievement-progress">${progressText(series.value, next.target)}</span>
            <span class="achievement-pips">${series.grades.map(pip)}</span>
        </summary>
        <ol class="achievement-grades">
            ${series.grades.map(gradeTemplate)}
        </ol>
    </details>`;
}

function singleTemplate(single: Single): TemplateResult {
    if (single === "locked_secret") {
        return html`<li data-unlocked="false">
            <span class="achievement-pip" data-unlocked="false" aria-hidden="true"></span>
            <span class="achievement-name">${t("achievements.secret")}</span>
        </li>`;
    }
    return html`<li data-unlocked=${single.unlocked ? "true" : "false"}>
        ${pip(single)}
        <span class="achievement-name"
            >${catalogueText("name", single.id)}${newMark(single.isNew)}<span class="lobby-visually-hidden"
                >${t(TIER_NAMES[single.tier])}</span
            >${unlockedText(single.unlocked)}</span
        >
        ${
            single.target > 1
                ? html`<span class="achievement-progress">${progressText(single.value, single.target)}</span>`
                : nothing
        }
        <span class="achievement-condition">${catalogueText("condition", single.id)}</span>
    </li>`;
}

function groupTemplate(group: Group): TemplateResult {
    return html`<section class="achievement-group">
        <h3>${catalogueText("group", group.id)}</h3>
        <div class="achievement-panel">
            ${group.series.map(seriesTemplate)}
            ${
                group.singles.length === 0
                    ? nothing
                    : html`<ul class="achievement-singles">
                          ${group.singles.map(singleTemplate)}
                      </ul>`
            }
        </div>
    </section>`;
}

function guestTemplate(): TemplateResult {
    const next = new URLSearchParams({ next: window.location.pathname });
    const register = html`<a href="/register?${next.toString()}">${t("achievements.guest_register_link")}</a>`;
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t("achievements.guest_title")}</p>
        <p class="lobby-empty-hint">${tParts("achievements.guest_hint", { register })}</p>
    </div>`;
}

function totalTemplate({ total, unlocked }: Achievements): TemplateResult {
    return html`<span class="lobby-table-count">${t("achievements.total", { total, unlocked })}</span>`;
}

function contentTemplate({ achievements, failure }: AchievementsState): TemplateResult {
    if (failure === "guest") {
        return guestTemplate();
    }
    return achievements === null
        ? listLoadingTemplate("rows", LOADING_ROWS)
        : html`${achievements.groups.map(groupTemplate)}`;
}

export function pageTitle(): string {
    return t("page.title.with_page", { page: t("achievements.title") });
}

export function renderAchievements(host: HTMLElement, state: AchievementsState): void {
    document.title = pageTitle();
    if (state.failure === "failed") {
        render(pageFailedView(), host);
        return;
    }
    const { achievements } = state;
    render(
        html`<section class="lobby-section achievements-page">
            <header class="lobby-section-header">
                <h2>${t("achievements.title")}</h2>
                ${achievements === null ? nothing : totalTemplate(achievements)}
            </header>
            ${contentTemplate(state)}
        </section>`,
        host,
    );
}
