import { readFile, readdir, writeFile } from "node:fs/promises";

import { loadConfig, optimize } from "svgo";

import { TILE_SETS } from "../src/entities/tile/lib/tile-config.ts";

const SUIT_ORDER = "mpsz";
const FACE_VIEW_BOX = "0 0 300 400";

/**
 * Extract the inner content from an SVG string (everything between the root
 * <svg> opening tag and the closing </svg> tag). Operates on clean SVGO output
 * where the root element is always a single top-level <svg>.
 *
 * Self-closing SVGs (e.g. `<svg ... />`) are valid — they indicate an empty
 * tile face (a set may leave its haku blank). Returns an empty string in that case.
 */
function extractSvgInner(svgString: string): string {
    // Self-closing root element: <svg ... />
    if (svgString.trimEnd().endsWith("/>")) {
        return "";
    }
    const openTagEnd = svgString.indexOf(">") + 1;
    const closeTagStart = svgString.lastIndexOf("</svg>");
    if (openTagEnd <= 0 || closeTagStart === -1) {
        throw new Error("Malformed SVG: missing root <svg> element");
    }
    return svgString.slice(openTagEnd, closeTagStart);
}

/** Suit by suit, so each suit's faces sit together inside a compressor's window. */
function bySuitThenNumber(first: string, second: string): number {
    return (
        SUIT_ORDER.indexOf(first[1]) - SUIT_ORDER.indexOf(second[1]) || first.localeCompare(second)
    );
}

async function buildSprite(name: string): Promise<void> {
    const tilesDir = new URL(`../src/assets/tiles/faces/${name}/`, import.meta.url);
    const output = new URL(`../src/assets/tiles/sprites/${name}.svg`, import.meta.url);
    const config = await loadConfig();
    const entries = await readdir(tilesDir);
    const files = entries.filter((f) => f.endsWith(".svg")).toSorted(bySuitThenNumber);

    let totalRawBytes = 0;
    const inners: string[] = [];

    for (const file of files) {
        const raw = await readFile(new URL(file, tilesDir), "utf8");
        totalRawBytes += Buffer.byteLength(raw);

        const result = optimize(raw, { ...config, path: file });
        inners.push(extractSvgInner(result.data));
    }

    const symbols = files.map((file, index) => {
        const id = `tile-${file.replace(".svg", "")}`;
        return `<symbol id="${id}" viewBox="${FACE_VIEW_BOX}" overflow="visible">${inners[index]}</symbol>`;
    });

    const sprite = [
        '<svg xmlns="http://www.w3.org/2000/svg" style="display:none">',
        ...symbols,
        "</svg>",
        "",
    ].join("\n");

    await writeFile(output, sprite);

    const spriteBytes = Buffer.byteLength(sprite);
    const pct = ((1 - spriteBytes / totalRawBytes) * 100).toFixed(1);
    console.log(
        `Sprite ${name}: ${files.length} tiles, ${totalRawBytes} -> ${spriteBytes} bytes (${pct}% reduction)`,
    );
}

async function main(): Promise<void> {
    const names = process.argv[2] ? [process.argv[2]] : TILE_SETS;
    for (const name of names) {
        await buildSprite(name);
    }
}

main().catch((error) => {
    console.error("Sprite generation failed:", error);
    process.exit(1);
});
