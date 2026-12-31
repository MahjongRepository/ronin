import { build } from "vite";

await build({
    build: { write: false },
    logLevel: "warn",
    plugins: [
        {
            generateBundle: {
                handler(_options, bundle) {
                    const stylesheets = Object.values(bundle)
                        .filter((output) => output.type === "asset")
                        .filter((output) => output.fileName.endsWith(".css"));
                    for (const output of stylesheets) {
                        const css = String(output.source);
                        if (
                            /storybook|footer-dev-links|data-theme=["']?light|prefers-color-scheme|\.(?:contrast|grid|overflow-auto)\b/.test(
                                css,
                            )
                        ) {
                            throw new Error(
                                `Development or unused theme CSS in ${output.fileName}`,
                            );
                        }
                        if (/@media[^{]*(?:\bnot\s*\(|[<>])/.test(css)) {
                            throw new Error(
                                `A media query Safari 16.0 cannot read in ${output.fileName}`,
                            );
                        }
                    }
                },
                order: "post",
            },
            name: "check-production-assets",
        },
    ],
});
