interface CssAsset {
    fileName: string;
    source: string | Uint8Array;
    type: "asset";
}

export function namedMediaNot(css: string): string {
    return css.replace(/@media[^{]*/g, (query) => query.replace(/\bnot\s*\(/g, "not all and ("));
}

export function mediaNotQueriesForSafari16() {
    return {
        apply: "build" as const,
        enforce: "post" as const,
        generateBundle(
            _options: unknown,
            bundle: Record<string, CssAsset | { type: "chunk" }>,
        ): void {
            for (const file of Object.values(bundle)) {
                if (file.type === "asset" && file.fileName.endsWith(".css")) {
                    file.source = namedMediaNot(
                        typeof file.source === "string"
                            ? file.source
                            : new TextDecoder().decode(file.source),
                    );
                }
            }
        },
        name: "media-not-queries",
    };
}
