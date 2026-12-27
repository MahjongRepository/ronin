import { type ViewRoute, lazyRoute } from "@ronin/shared/router";
import { html, render } from "lit-html";

import { pageCodeFailedView } from "@/app/page-failed";
import { type MessageKey, t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";

const LOADING_ROWS = 6;

function renderPageLoading(host: HTMLElement): void {
    render(
        html`<section class="lobby-section">${listLoadingTemplate("rows", LOADING_ROWS)}</section>`,
        host,
    );
}

/**
 * Routes whose pages share a module that loads on first use. Until then `drawLoading` stands in under the tab name
 * `title`; once it is here, a page mounts at once, so moving between them never shows an empty page.
 */
export function lazyPages<Page>(
    title: MessageKey,
    load: () => Promise<Page>,
    drawLoading: (host: HTMLElement, params: Record<string, string>) => void = renderPageLoading,
): (pattern: RegExp, open: (page: Page) => ViewRoute["mount"]) => ViewRoute {
    let loaded: Page | null = null;
    function nameTab(): void {
        document.title = t("page.title.with_page", { page: t(title) });
    }
    return (pattern, open) => {
        const route = lazyRoute(
            pattern,
            async () => {
                loaded = await load();
                return open(loaded);
            },
            pageCodeFailedView,
        );
        return {
            mount: (host, params, url) => {
                if (loaded !== null) {
                    return open(loaded)(host, params, url);
                }
                nameTab();
                drawLoading(host, params);
                const view = route.mount(host, params, url);
                return {
                    rerender: () => {
                        if (loaded === null) {
                            nameTab();
                        }
                        view.rerender();
                    },
                    unmount: view.unmount,
                    get update() {
                        return view.update;
                    },
                };
            },
            pattern,
        };
    };
}
