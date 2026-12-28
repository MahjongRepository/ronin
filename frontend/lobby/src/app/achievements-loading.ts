import { type TemplateResult, html, nothing, render } from "lit-html";

import { LEARN_SHOWN } from "@/app/learn-shown";
import { lastKnownUser } from "@/app/session";
import { t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { type Medals } from "@/medals";
import { medalsTemplate } from "@/medals-ui";
import { ownStatsHref, statsPathOfPlayer } from "@/stats/state";
import { sectionsNav } from "@/stats/ui";

const LOADING_CATEGORIES = LEARN_SHOWN ? 7 : 6;
const LOADING_PLATES = 6;

export interface Banner {
    readonly bar: TemplateResult;
    readonly count: string | null;
    readonly medals: Medals | null;
    readonly title: string;
    readonly username: string | null;
}

export function achievementsFrame(isOwn: boolean, content: TemplateResult): TemplateResult {
    return html`<div class="stats-page">
        ${sectionsNav(isOwn ? "mine" : null, null)} ${content}
    </div>`;
}

export function bannerTemplate({ bar, count, medals, title, username }: Banner): TemplateResult {
    return html`<header class="achievements-banner">
        <div class="achievements-heading">
            ${
                username === null
                    ? nothing
                    : html`<a
                          class="achievements-player"
                          href=${statsPathOfPlayer(username, null) ?? ownStatsHref(null)}
                          >${username}</a
                      >`
            }
            <h2>${title}</h2>
            ${count === null ? nothing : html`<span class="lobby-table-count">${count}</span>`}
        </div>
        ${medalsTemplate(medals)} ${bar}
    </header>`;
}

function platesLoadingTemplate(): TemplateResult {
    return html`<div class="achievements-content list-loading" aria-hidden="true">
        <div class="list-loading-items">
            <span class="list-loading-bar achievements-loading-title"></span>
            <div class="achievement-plates">
                ${Array.from(
                    { length: LOADING_PLATES },
                    () => html`<div class="achievements-loading-plate">
                        <span class="list-loading-bar list-loading-bar--lead"></span>
                        <span class="list-loading-bar list-loading-bar--body"></span>
                    </div>`,
                )}
            </div>
        </div>
    </div>`;
}

export function nameAchievementsTab(): void {
    document.title = t("page.title.with_page", { page: t("nav.achievements") });
}

export function renderAchievementsLoading(
    host: HTMLElement,
    username: string | null,
    opensCategory: boolean,
): void {
    const ownName = lastKnownUser()?.username ?? null;
    const isOwn = username === null || username === ownName;
    const title = t("nav.achievements");
    nameAchievementsTab();
    render(
        achievementsFrame(
            isOwn,
            html`<section
                class="lobby-section achievements-page"
                data-view=${opensCategory ? "category" : "summary"}
            >
                ${bannerTemplate({
                    bar: html`<span class="lobby-progress-bar"></span>`,
                    count: null,
                    medals: null,
                    title,
                    username: username ?? ownName,
                })}
                <div class="achievements-layout">
                    ${listLoadingTemplate("rows", LOADING_CATEGORIES)} ${platesLoadingTemplate()}
                </div>
            </section>`,
        ),
        host,
    );
}
