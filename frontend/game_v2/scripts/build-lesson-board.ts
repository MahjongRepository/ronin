import { mkdir, readFile, writeFile } from "node:fs/promises";

import { chromium } from "playwright";

const OUTPUT = new URL("../../lobby/src/learn/board/", import.meta.url);
const CROP = { height: 334, left: 250, top: 266, width: 400 };
const PIXEL_RATIO = 2;
const LANGUAGES = [
    { browser: "en-US", locale: "en", winds: "latin" },
    { browser: "ja-JP", locale: "ja", winds: "kanji" },
    { browser: "ru-RU", locale: "ru", winds: "cyrillic" },
] as const;

const [fontPath] = process.argv.slice(2);
const port = process.env.LOBBY_PORT;
if (fontPath === undefined || port === undefined) {
    throw new Error("usage: LOBBY_PORT=<port> npm run lesson-board -- <Inter.ttf>");
}
const fontFile = await readFile(fontPath);
const font = fontFile.toString("base64");
const styles = `
    @font-face { font-family: ShotFont; font-weight: 100 900; src: url(data:font/ttf;base64,${font}); }
    :root, [lang] { --ronin-font: ShotFont, "Noto Sans CJK JP", sans-serif !important; }
    .board-center__wind { visibility: hidden; }
`;

await mkdir(OUTPUT, { recursive: true });
const browser = await chromium.launch();
try {
    await Promise.all(
        LANGUAGES.map(async ({ browser: language, locale, winds }) => {
            const context = await browser.newContext({
                bypassCSP: true,
                deviceScaleFactor: PIXEL_RATIO,
                locale: language,
                viewport: { height: 900, width: 900 },
            });
            await context.addInitScript(
                (choice) => {
                    localStorage.setItem("ronin.v2.motion", JSON.stringify({ animations: false }));
                    localStorage.setItem("ronin.v2.tile-labels", "true");
                    localStorage.setItem("ronin.v2.winds", JSON.stringify(choice));
                },
                { locale, script: winds },
            );
            const page = await context.newPage();
            await page.goto(`http://localhost:${port}/play/storybook/board?state=early_round`);
            await page.waitForSelector(".board-center");
            await page.addStyleTag({ content: styles });
            await page.waitForFunction(
                () =>
                    document.documentElement.dataset.tileSprite === "ready" &&
                    document.fonts.status === "loaded",
            );
            const shot = await page.screenshot();
            const webp = await page.evaluate(
                async ({ crop, png, ratio }) => {
                    const image = new Image();
                    image.src = `data:image/png;base64,${png}`;
                    await image.decode();
                    const canvas = document.createElement("canvas");
                    canvas.width = crop.width * ratio;
                    canvas.height = crop.height * ratio;
                    canvas
                        .getContext("2d")
                        ?.drawImage(image, -crop.left * ratio, -crop.top * ratio);
                    return canvas.toDataURL("image/webp", 0.85).split(",")[1] ?? "";
                },
                { crop: CROP, png: shot.toString("base64"), ratio: PIXEL_RATIO },
            );
            await writeFile(new URL(`${locale}.webp`, OUTPUT), Buffer.from(webp, "base64"));
        }),
    );
} finally {
    await browser.close();
}
