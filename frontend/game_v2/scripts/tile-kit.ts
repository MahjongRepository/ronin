import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
    FACE_ART_VIEW,
    type FaceBox,
    type FaceSuit,
    flatCardBox,
} from "../src/entities/tile/lib/tile-body.ts";

const TILE_KIT_OUTPUT = resolve(
    import.meta.dirname,
    "../../../backend/game_v2/internal/tileimage/kit.svg",
);

const BACK_SYMBOL = "back";
/** Every face the kit holds, once each: the game server refuses a kit that lacks one. */
const KIT_FACES: readonly string[] = [
    ..."mps"
        .split("")
        .flatMap((suit) => Array.from({ length: 10 }, (_unused, rank) => `${rank}${suit}`)),
    ...Array.from({ length: 7 }, (_unused, rank) => `${rank + 1}z`),
];
const BACK_CARD_SUIT: FaceSuit = "p";
const RIM_SHARE = 0.025;
const ARTICLE_FACE_PAINT: CardPaint = { fill: "#ffffff", rim: "#cfcfcf" };

interface CardPaint {
    readonly fill: string;
    readonly rim: string;
}

interface KitSources {
    readonly sprite: string;
    readonly theme: string;
    readonly tileStyles: string;
}

async function readKitSources(faceSet: string): Promise<KitSources> {
    const [sprite, theme, tileStyles] = await Promise.all(
        [
            `../src/assets/tiles/sprites/${faceSet}.svg`,
            "../src/styles/_theme.scss",
            "../src/styles/_tile.scss",
        ].map((path) => readFile(resolve(import.meta.dirname, path), "utf8")),
    );
    return { sprite, theme, tileStyles };
}

/**
 * The flat tile kit the game server draws tile images from: one self-contained symbol per face and one for the back,
 * each a card in its suit's art frame: white faces for article pages, the back in the theme's literal colours.
 */
function buildTileKit({ sprite, theme, tileStyles }: KitSources): string {
    const cornerShare = Number(scssVariable(tileStyles, "corner-share"));
    const backPaint = { fill: themeColour(theme, "back"), rim: themeColour(theme, "back-shade") };
    const faces = spriteFaces(sprite).map(({ face, inner, viewBox }) => {
        const card = flatCardBox(suitOf(face));
        const art = `<svg x="0" y="0" width="${FACE_ART_VIEW.width}" height="${FACE_ART_VIEW.height}" viewBox="${viewBox}" overflow="visible">${inner}</svg>`;
        return kitSymbol(face, card, `${cardRect(card, ARTICLE_FACE_PAINT, cornerShare)}${art}`);
    });
    const backCard = flatCardBox(BACK_CARD_SUIT);
    const back = kitSymbol(BACK_SYMBOL, backCard, cardRect(backCard, backPaint, cornerShare));
    return [
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
        ...faces,
        back,
        "</svg>",
        "",
    ].join("\n");
}

const PREVIEW_FACES: readonly string[] = ["5m", "5p", "5s", "1z"];
const PREVIEW_CARD = { gap: 24, height: 400, width: 300 };

/** A row of flat cards showing the set's 5m, 5p, 5s and 1z, in the theme's tile-face colours: the tile set's preview. */
function buildTilePreview({ sprite, theme, tileStyles }: KitSources): string {
    const cornerShare = Number(scssVariable(tileStyles, "corner-share"));
    const paint = {
        fill: themeColour(theme, "tile-face-light"),
        rim: themeColour(theme, "tile-face-rim"),
    };
    const faces = spriteFaces(sprite);
    const cards = PREVIEW_FACES.map((id, index) => {
        const { inner, viewBox } = faces.find(({ face }) => face === id) ?? {
            inner: "",
            viewBox: "",
        };
        const card = flatCardBox(suitOf(id));
        const art = `<svg width="${FACE_ART_VIEW.width}" height="${FACE_ART_VIEW.height}" viewBox="${viewBox}" overflow="visible">${inner}</svg>`;
        const left = index * (PREVIEW_CARD.width + PREVIEW_CARD.gap);
        return `<svg x="${left}" width="${PREVIEW_CARD.width}" height="${PREVIEW_CARD.height}" viewBox="${numbers(card.left, card.top, card.width, card.height)}">${cardRect(card, paint, cornerShare)}${art}</svg>`;
    });
    const width = PREVIEW_FACES.length * (PREVIEW_CARD.width + PREVIEW_CARD.gap) - PREVIEW_CARD.gap;
    return [
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${PREVIEW_CARD.height}">`,
        ...cards,
        "</svg>",
        "",
    ].join("\n");
}

interface SpriteFace {
    readonly face: string;
    readonly inner: string;
    readonly viewBox: string;
}

function spriteFaces(sprite: string): readonly SpriteFace[] {
    const symbols = sprite.matchAll(
        /<symbol id="tile-(?<face>[0-9][mpsz])" viewBox="(?<viewBox>[^"]+)"[^>]*>(?<inner>.*?)<\/symbol>/gs,
    );
    const faces = [...symbols].map(({ groups }) => ({
        face: groups?.face ?? "",
        inner: groups?.inner ?? "",
        viewBox: groups?.viewBox ?? "",
    }));
    const held = faces.map(({ face }) => face);
    const missing = KIT_FACES.filter((face) => !held.includes(face));
    const extra = held.filter(
        (face, index) => !KIT_FACES.includes(face) || held.indexOf(face) !== index,
    );
    if (missing.length > 0 || extra.length > 0) {
        throw new Error(
            `the tile sprite must hold each face once; missing: ${missing.join(", ") || "none"}, extra: ${extra.join(", ") || "none"}`,
        );
    }
    return faces;
}

function suitOf(face: string): FaceSuit {
    const suit = face.at(-1);
    if (suit === "m" || suit === "p" || suit === "s" || suit === "z") {
        return suit;
    }
    throw new Error(`not a tile face: ${face}`);
}

function kitSymbol(id: string, card: FaceBox, content: string): string {
    return `<symbol id="t-${id}" viewBox="${numbers(card.left, card.top, card.width, card.height)}">${content}</symbol>`;
}

function cardRect(card: FaceBox, { fill, rim }: CardPaint, cornerShare: number): string {
    const stroke = card.width * RIM_SHARE;
    const left = round(card.left + stroke / 2);
    const top = round(card.top + stroke / 2);
    const width = round(card.width - stroke);
    const height = round(card.height - stroke);
    const radius = round(card.width * cornerShare - stroke / 2);
    return `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" stroke="${rim}" stroke-width="${round(stroke)}"/>`;
}

function numbers(...values: readonly number[]): string {
    return values.map(round).join(" ");
}

function round(value: number): number {
    return Math.round(value * 100) / 100;
}

function themeColour(theme: string, token: string): string {
    const match = new RegExp(`--ronin-${token}:\\s*(#[0-9a-f]{6});`).exec(theme);
    if (match === null) {
        throw new Error(`the theme holds no hex colour --ronin-${token}`);
    }
    return match[1];
}

function scssVariable(styles: string, name: string): string {
    const match = new RegExp(`^\\$${name}:\\s*([^;]+);`, "m").exec(styles);
    if (match === null) {
        throw new Error(`the tile styles hold no $${name}`);
    }
    return match[1];
}

async function readCommittedKit(): Promise<string> {
    return readFile(TILE_KIT_OUTPUT, "utf8");
}

export {
    KIT_FACES,
    RIM_SHARE,
    TILE_KIT_OUTPUT,
    buildTileKit,
    buildTilePreview,
    readCommittedKit,
    readKitSources,
};
