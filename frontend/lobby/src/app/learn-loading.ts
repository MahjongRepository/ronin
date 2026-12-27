import { html, render } from "lit-html";

import { t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";

const LOADING_COURSES = 2;
const LOADING_ROWS = 4;

export function renderLearnLoading(host: HTMLElement, isHub: boolean): void {
    const title = t("nav.learn");
    document.title = t("page.title.with_page", { page: title });
    render(
        html`<section class="lobby-section learn-page">
            ${
                isHub
                    ? html`<h1>${title}</h1>
                          ${listLoadingTemplate("entries", LOADING_COURSES)}`
                    : listLoadingTemplate("rows", LOADING_ROWS)
            }
        </section>`,
        host,
    );
}
