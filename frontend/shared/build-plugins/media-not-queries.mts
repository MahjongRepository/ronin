interface BuiltAsset {
    fileName: string;
    source: string | Uint8Array;
    type: "asset";
}

const MEDIA_PRELUDE = /@media[^{]*/g;
const NOT_WITHOUT_MEDIA_TYPE = /(?<start>@media|,)\s*not\s*\(/g;
const UNREADABLE_IN_SAFARI_16 = /\bnot\s*\(|\(\s*not\b|[<>]/;

export function mediaNotQueriesForSafari16() {
    return {
        apply: "build" as const,
        generateBundle: {
            handler(
                _options: unknown,
                bundle: Record<string, BuiltAsset | { type: "chunk" }>,
            ): void {
                for (const file of Object.values(bundle)) {
                    if (file.type === "asset" && /\.(?:css|html)$/.test(file.fileName)) {
                        const text =
                            typeof file.source === "string"
                                ? file.source
                                : new TextDecoder().decode(file.source);
                        file.source = text.replace(MEDIA_PRELUDE, (prelude) => {
                            const named = prelude.replace(
                                NOT_WITHOUT_MEDIA_TYPE,
                                "$<start> not all and (",
                            );
                            if (UNREADABLE_IN_SAFARI_16.test(named)) {
                                throw new Error(
                                    `Safari 16.0 cannot read "${named}" in ${file.fileName}`,
                                );
                            }
                            return named;
                        });
                    }
                }
            },
            order: "post" as const,
        },
        name: "media-not-queries-for-safari-16",
    };
}
