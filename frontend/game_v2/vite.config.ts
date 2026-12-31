import { resolve } from "path";

import { deprecations } from "sass";
import { defineConfig } from "vite";

import { brotliCopies } from "../shared/build-plugins/brotli-copies.mts";
import { mediaNotQueriesForSafari16 } from "../shared/build-plugins/media-not-queries.mts";
import { SUPPORTED_BROWSERS } from "../shared/build-plugins/supported-browsers.mts";
import { inlinePageLoaderStyle } from "./scripts/page-loader-style.ts";
import { createProductionAssetCheck } from "./scripts/production-assets.ts";
import { serveTileSpritePreload } from "./scripts/tile-sprite-preload.ts";

const activeSassDeprecations = Object.values(deprecations).filter((d) => d.status === "active");

const port = parseInt(process.env.GAME_V2_VITE_PORT || "5175", 10);

export default defineConfig({
    appType: "mpa",
    assetsInclude: ["**/*.msgpack"],
    base: "/game-assets/v2/",
    build: {
        emptyOutDir: true,
        outDir: "dist",
        rolldownOptions: {
            output: {
                codeSplitting: {
                    groups: [
                        {
                            name: "vendor",
                            test: /\/node_modules\/(?:zod|lit-html|@msgpack\/msgpack)(?=\/)/,
                        },
                    ],
                },
            },
        },
        target: SUPPORTED_BROWSERS,
    },
    css: {
        preprocessorOptions: {
            scss: {
                fatalDeprecations: activeSassDeprecations,
            },
        },
    },
    plugins: [
        inlinePageLoaderStyle(),
        serveTileSpritePreload(),
        createProductionAssetCheck(),
        mediaNotQueriesForSafari16(),
        brotliCopies(),
    ],
    publicDir: "legal",
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
            "@ronin/shared": resolve(import.meta.dirname, "../shared/src"),
        },
        dedupe: ["lit-html"],
    },
    server: {
        hmr: { clientPort: port },
        port,
        strictPort: true,
    },
});
