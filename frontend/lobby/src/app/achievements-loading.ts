import { type TemplateResult, html, nothing, render } from "lit-html";

import { t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { medalsTemplate } from "@/medals-ui";
import { playerStatsPath } from "@/stats/state";
import { sectionsNav } from "@/stats/ui";

const LOADING_ROWS = 6;

export function achievementsFrame(
    username: string | null,
    isOwn: boolean,
    content: TemplateResult,
): TemplateResult {
    return html`<div class="stats-page">
        ${sectionsNav(isOwn ? "mine" : null, null)}
        ${
            username === null
                ? nothing
                : html`<a class="achievements-player" href=${playerStatsPath(username)}>${username}</a>`
        }
        ${content}
    </div>`;
}

export function renderAchievementsLoading(host: HTMLElement, username: string | null): void {
    const title = t("nav.achievements");
    document.title = t("page.title.with_page", { page: title });
    render(
        achievementsFrame(
            username,
            false,
            html`<section class="lobby-section achievements-page">
                <header class="achievements-banner">
                    <h2>${title}</h2>
                    ${medalsTemplate(null)}
                    <span class="achievement-bar"></span>
                </header>
                ${listLoadingTemplate("rows", LOADING_ROWS)}
            </section>`,
        ),
        host,
    );
}
