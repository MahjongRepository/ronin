import { resolve } from "path";

import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
            "@ronin/shared": resolve(import.meta.dirname, "../shared/src"),
        },
        dedupe: ["lit-html"],
    },
    server: {
        fs: {
            allow: [resolve(import.meta.dirname, "..")],
        },
    },
    test: {
        coverage: {
            exclude: ["src/**/*.test.ts"],
            include: ["src/**/*.ts"],
            provider: "v8",
        },
        environment: "happy-dom",
        environmentOptions: {
            happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: true } },
        },
        include: ["src/**/*.test.ts"],
        setupFiles: ["./src/__tests__/load-languages.ts"],
    },
});
