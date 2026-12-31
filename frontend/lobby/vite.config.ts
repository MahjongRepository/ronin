import { resolve } from "path";

import { deprecations } from "sass";
import { defineConfig } from "vite";

import { brotliCopies } from "../shared/build-plugins/brotli-copies.mts";
import { mediaNotQueriesForSafari16 } from "../shared/build-plugins/media-not-queries.mts";
import { SUPPORTED_BROWSERS } from "../shared/build-plugins/supported-browsers.mts";

const activeSassDeprecations = Object.values(deprecations).filter((d) => d.status === "active");

export default defineConfig(({ command }) => ({
    base: command === "build" ? "/lobby-assets/" : "/",
    build: {
        emptyOutDir: true,
        manifest: true,
        outDir: "dist",
        rollupOptions: {
            input: {
                lobby: resolve(import.meta.dirname, "src/index.ts"),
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
    plugins: [mediaNotQueriesForSafari16(), brotliCopies()],
    publicDir: "legal",
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
            "@ronin/shared": resolve(import.meta.dirname, "../shared/src"),
        },
        dedupe: ["lit-html"],
    },
    server: {
        cors: true,
        origin: `http://localhost:${process.env.VITE_PORT || "5173"}`,
        port: parseInt(process.env.VITE_PORT || "5173", 10),
        strictPort: true,
    },
}));
