import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { type Plugin } from "vite";

const PAGE_LOADER_SLOT = "<style data-page-loader></style>";
const PAGE_LOADER_STYLE = resolve(import.meta.dirname, "../../shared/src/page-loader.css");

/**
 * Inline the page loader's styles, which the lobby's room draws from the same file, into `index.html`'s slot, so the
 * loader paints before any stylesheet arrives and looks the same on both pages.
 */
export function inlinePageLoaderStyle(): Plugin {
    return {
        name: "ronin-inline-page-loader-style",
        transformIndexHtml: {
            handler(page) {
                if (page.split(PAGE_LOADER_SLOT).length !== 2) {
                    throw new Error(`index.html needs exactly one ${PAGE_LOADER_SLOT}`);
                }
                const style = readFileSync(PAGE_LOADER_STYLE, "utf8");
                return page.replace(PAGE_LOADER_SLOT, () => `<style>\n${style}</style>`);
            },
            order: "pre",
        },
    };
}
