import { type LoadingPage, type ViewRoute, lazyRoute } from "@ronin/shared/router";
import { html, render } from "lit-html";

import { pageCodeFailedView } from "@/app/page-failed";
import { watchSlowAnswer } from "@/connection-notice";
import { t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";

const LOADING_ROWS = 6;

function renderPageLoading(host: HTMLElement): void {
    render(
        html`<section class="lobby-section">${listLoadingTemplate("rows", LOADING_ROWS)}</section>`,
        host,
    );
}

/**
 * Routes whose pages share a module that loads on first use. Until then `drawLoading` stands in under the page's own
 * tab name; once it is here, a page mounts at once, so moving between them never shows an empty page.
 */
export function lazyPages<Page>(
    load: () => Promise<Page>,
    drawLoading: LoadingPage["draw"] = renderPageLoading,
): (
    pattern: RegExp,
    title: (params: Record<string, string>) => string,
    open: (page: Page) => ViewRoute["mount"],
) => ViewRoute {
    let loaded: Page | null = null;
    return (pattern, title, open) => {
        const route = lazyRoute(
            pattern,
            async () => {
                loaded = await load();
                return open(loaded);
            },
            pageCodeFailedView,
            {
                draw: drawLoading,
                nameTab: (params) => {
                    document.title = t("page.title.with_page", { page: title(params) });
                },
                watch: watchSlowAnswer,
            },
        );
        return {
            mount: (host, params, url) =>
                loaded === null ? route.mount(host, params, url) : open(loaded)(host, params, url),
            pattern,
        };
    };
}
