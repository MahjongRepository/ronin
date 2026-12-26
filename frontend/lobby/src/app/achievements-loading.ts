import { html, render } from "lit-html";

import { t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";

const LOADING_ROWS = 8;

export function renderAchievementsLoading(host: HTMLElement): void {
    const title = t("nav.achievements");
    document.title = t("page.title.with_page", { page: title });
    render(
        html`<section class="lobby-section achievements-page">
            <header class="lobby-section-header"><h2>${title}</h2></header>
            ${listLoadingTemplate("rows", LOADING_ROWS)}
        </section>`,
        host,
    );
}
