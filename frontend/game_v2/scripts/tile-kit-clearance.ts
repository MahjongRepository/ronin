import { chromium } from "playwright";

import { RIM_SHARE } from "./tile-kit.ts";

const RASTER_SCALE = 4;
const INK_ALPHA = 40;

interface ArtClearance {
    readonly face: string;
    /** The art's least gap to the rim's inner edge on any side, in card units; negative where it paints over it. */
    readonly least: number;
}

/**
 * Measure, in a headless browser, how far each face's art stays inside its card's rim: each kit symbol drawn without
 * its card, the art's painted bounds against the rim's inner edge. A blank face is left out.
 */
async function measureArtClearance(kit: string): Promise<readonly ArtClearance[]> {
    const symbols = [
        ...kit.matchAll(
            /^<symbol id="t-(?<face>[0-9][mpsz])" viewBox="(?<box>[^"]+)">(?<inner>.*)<\/symbol>$/gm,
        ),
    ].map(({ groups }) => ({
        box: groups?.box ?? "",
        face: groups?.face ?? "",
        inner: groups?.inner ?? "",
    }));
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        return await page.evaluate(
            async ({ alpha, rimShare, scale, symbols: faces }) => {
                const clearances: ArtClearance[] = [];
                for (const { box, face, inner } of faces) {
                    const [left, top, width, height] = box.split(" ").map(Number);
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.round(width * scale);
                    canvas.height = Math.round(height * scale);
                    const context = canvas.getContext("2d", { willReadFrequently: true });
                    if (context === null) {
                        throw new Error("no 2d canvas context to measure the kit's art");
                    }
                    const art = inner.replace(/^<rect[^>]*\/>/, "");
                    const markup = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${canvas.width}" height="${canvas.height}" viewBox="${left} ${top} ${width} ${height}">${art}</svg>`;
                    const image = new Image();
                    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
                    await image.decode();
                    context.drawImage(image, 0, 0);
                    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
                    let [minX, minY, maxX, maxY] = [canvas.width, canvas.height, -1, -1];
                    for (let index = 3; index < data.length; index += 4) {
                        if (data[index] > alpha) {
                            const pixel = (index - 3) / 4;
                            const column = pixel % canvas.width;
                            const row = Math.floor(pixel / canvas.width);
                            [minX, minY] = [Math.min(minX, column), Math.min(minY, row)];
                            [maxX, maxY] = [Math.max(maxX, column), Math.max(maxY, row)];
                        }
                    }
                    if (maxX >= 0) {
                        const rim = width * rimShare;
                        const gaps = [
                            minX / scale,
                            width - (maxX + 1) / scale,
                            minY / scale,
                            height - (maxY + 1) / scale,
                        ];
                        clearances.push({ face, least: Math.min(...gaps) - rim });
                    }
                }
                return clearances;
            },
            { alpha: INK_ALPHA, rimShare: RIM_SHARE, scale: RASTER_SCALE, symbols },
        );
    } finally {
        await browser.close();
    }
}

export { measureArtClearance };
