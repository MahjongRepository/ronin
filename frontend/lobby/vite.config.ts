import { resolve } from "path";

import { deprecations } from "sass";
import { defineConfig } from "vite";

import { brotliCopies } from "../shared/build-plugins/brotli-copies.mts";

const activeSassDeprecations = Object.values(deprecations).filter((d) => d.status === "active");

const isReleaseBuild = !["", "dev"].includes(process.env.APP_VERSION ?? "");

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
    },
    css: {
        preprocessorOptions: {
            scss: {
                fatalDeprecations: activeSassDeprecations,
            },
        },
    },
    define: {
        "import.meta.env.VITE_RELEASE_BUILD": JSON.stringify(isReleaseBuild),
    },
    plugins: [brotliCopies()],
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
