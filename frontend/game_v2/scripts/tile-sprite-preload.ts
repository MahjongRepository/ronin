import { resolve } from "node:path";

import { type Plugin } from "vite";

const BUILT_HREF = "../shared/src/tile-sprites/ronin.svg";
const SERVED_HREF = `/@fs${resolve(import.meta.dirname, "../../shared/src/tile-sprites/ronin.svg")}`;

export function serveTileSpritePreload(): Plugin {
    return {
        apply: "serve",
        name: "ronin-serve-tile-sprite-preload",
        transformIndexHtml: {
            handler(page) {
                if (page.split(BUILT_HREF).length !== 2) {
                    throw new Error(`index.html needs exactly one ${BUILT_HREF}`);
                }
                return page.replace(BUILT_HREF, SERVED_HREF);
            },
            order: "pre",
        },
    };
}
