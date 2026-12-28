import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { render } from "lit-html";
import { compile } from "sass";
import { afterEach, describe, expect, it } from "vitest";

import { Tile, TileBack } from "@/entities/tile";

const SOURCE = resolve(import.meta.dirname, "../../../src");
const SHARED = resolve(import.meta.dirname, "../../../../shared/src");

const STYLE_ROOTS = [
    ["@ronin/shared/", SHARED],
    ["@/", SOURCE],
] as const;

function styleUrl(url: string): URL | null {
    for (const [prefix, root] of STYLE_ROOTS) {
        if (url.startsWith(prefix)) {
            const file = resolve(root, url.slice(prefix.length));
            return new URL(pathToFileURL(file).href);
        }
    }
    return null;
}

function gameStyles(): string {
    return compile(resolve(SOURCE, "styles/game-app.scss"), {
        importers: [{ findFileUrl: styleUrl }],
        quietDeps: true,
    }).css;
}

afterEach(() => {
    document.head.replaceChildren();
    document.body.replaceChildren();
});

describe("Tile edges", () => {
    it("nothing square clips a tile's drawing, which WebKit would cut into steps when the tile is turned", () => {
        const style = document.createElement("style");
        style.textContent = gameStyles();
        document.head.append(style);
        for (const tile of [Tile("1m", "face", { unevenTurnDegrees: 2 }), TileBack()]) {
            render(tile, document.body);
            const body = document.querySelector(".tile__body");
            expect(body).not.toBeNull();
            expect(getComputedStyle(body!).overflow).toBe("visible");
        }

        const bodies = readFileSync(resolve(SOURCE, "assets/tiles/sprites/bodies.svg"), "utf8");
        const symbols = [...bodies.matchAll(/<symbol [^>]*>/gu)].map(([tag]) => tag);
        expect(symbols.length).toBeGreaterThan(0);
        expect(symbols.filter((tag) => !tag.includes("overflow: visible"))).toEqual([]);
    });
});
