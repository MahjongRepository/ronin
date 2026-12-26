import { html, render } from "lit-html";

import { t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";

const LOADING_ROWS = 6;

export function renderAchievementsLoading(host: HTMLElement): void {
    const title = t("nav.achievements");
    document.title = t("page.title.with_page", { page: title });
    render(
        html`<section class="lobby-section achievements-page">
            <header class="achievements-banner">
                <h2>${title}</h2>
                <span class="achievements-medals"></span>
                <span class="achievement-bar"></span>
            </header>
            ${listLoadingTemplate("rows", LOADING_ROWS)}
        </section>`,
        host,
    );
}
