import { readFile, readdir, writeFile } from "node:fs/promises";

import { type Config, loadConfig, optimize } from "svgo";

import { TILE_SETS, type TileSet } from "../../shared/src/tile-sets.ts";
import { faceViewBox, measureInkCentresX } from "./tile-ink-centre.ts";
import { buildTilePreview, readKitSources } from "./tile-kit.ts";

const SUIT_ORDER = "mpsz";
const FACE_VIEW_BOX = "0 0 300 400";
/**
 * Sets whose faces are not centred when drawn, which the sprite centres across by ink weight, with the scale each suit
 * is drawn at: FluffyStuff's man, pin and honor faces fill less of their box than Ronin's.
 */
const INK_CENTRED_SUIT_SCALES: Partial<Record<TileSet, Readonly<Record<string, number>>>> = {
    "fluffy-stuff": { m: 1.08, p: 1.08, s: 1, z: 1.08 },
};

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

const FACES_SHARING_ART_UNDER_OWN_TRANSFORM = /^(?:\dm|1s)\.svg$/u;
const TRANSFORM_KEPT_ON_ITS_GROUP = {
    convertPathData: { applyTransforms: false, floatPrecision: 3 },
    convertTransform: false,
};

type Plugin = NonNullable<Config["plugins"]>[number];

function keepingGroupTransform(plugin: Plugin): Plugin {
    if (typeof plugin === "string" || plugin.name !== "preset-default") {
        return plugin;
    }
    const overrides = { ...plugin.params?.overrides, ...TRANSFORM_KEPT_ON_ITS_GROUP };
    return { ...plugin, params: { ...plugin.params, overrides } };
}

function configFor(file: string, config: Config): Config {
    if (!FACES_SHARING_ART_UNDER_OWN_TRANSFORM.test(file)) {
        return config;
    }
    return { ...config, plugins: (config.plugins ?? []).map(keepingGroupTransform) };
}

async function faceViewBoxes(
    name: TileSet,
    files: readonly string[],
    inners: readonly string[],
): Promise<readonly string[]> {
    const suitScales = INK_CENTRED_SUIT_SCALES[name];
    if (suitScales === undefined) {
        return inners.map(() => FACE_VIEW_BOX);
    }
    const centres = await measureInkCentresX(inners);
    return centres.map((centre, index) => faceViewBox(centre, suitScales[files[index][1]]));
}

async function writePreview(name: TileSet): Promise<void> {
    const output = new URL(`../../shared/src/tile-previews/${name}.svg`, import.meta.url);
    await writeFile(output, buildTilePreview(await readKitSources(name)));
}

async function buildSprite(name: TileSet): Promise<void> {
    const tilesDir = new URL(`../src/assets/tiles/faces/${name}/`, import.meta.url);
    const output = new URL(`../../shared/src/tile-sprites/${name}.svg`, import.meta.url);
    const config = (await loadConfig()) ?? {};
    const entries = await readdir(tilesDir);
    const files = entries.filter((f) => f.endsWith(".svg")).toSorted(bySuitThenNumber);

    let totalRawBytes = 0;
    const inners: string[] = [];

    for (const file of files) {
        const raw = await readFile(new URL(file, tilesDir), "utf8");
        totalRawBytes += Buffer.byteLength(raw);

        const result = optimize(raw, { ...configFor(file, config), path: file });
        inners.push(extractSvgInner(result.data));
    }

    const viewBoxes = await faceViewBoxes(name, files, inners);
    const symbols = files.map((file, index) => {
        const id = `tile-${file.replace(".svg", "")}`;
        return `<symbol id="${id}" viewBox="${viewBoxes[index]}" overflow="visible">${inners[index]}</symbol>`;
    });

    const sprite = [
        '<svg xmlns="http://www.w3.org/2000/svg" style="display:none">',
        ...symbols,
        "</svg>",
        "",
    ].join("\n");

    await writeFile(output, sprite);
    await writePreview(name);

    const spriteBytes = Buffer.byteLength(sprite);
    const pct = ((1 - spriteBytes / totalRawBytes) * 100).toFixed(1);
    console.log(
        `Sprite ${name}: ${files.length} tiles, ${totalRawBytes} -> ${spriteBytes} bytes (${pct}% reduction)`,
    );
}

async function main(): Promise<void> {
    const asked = process.argv.at(2);
    const names = TILE_SETS.filter((name) => asked === undefined || name === asked);
    if (names.length === 0) {
        throw new Error(`no tile set ${asked}; the sets are ${TILE_SETS.join(", ")}`);
    }
    for (const name of names) {
        await buildSprite(name);
    }
}

main().catch((error) => {
    console.error("Sprite generation failed:", error);
    process.exit(1);
});
