import { t } from "@ronin/shared/shared-i18n";
import { type TemplateResult, render } from "lit-html";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
    STANDING_BODY,
    StandingTile,
    TILE_FACES,
    TILE_LABELS_KEY,
    Tile,
    applyTileLabels,
    injectTileBodies,
    injectTileSprite,
    restoreTileLabels,
    spokenTileName,
} from "@/entities/tile";
import { WIND_SCRIPT_KEY } from "@/shared/i18n";

function renderTo(template: TemplateResult): HTMLElement {
    const el = document.createElement("div");
    render(template, el);
    return el;
}

const SPRITE =
    '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="tile-1m" viewBox="0 0 300 400"><path d="M0 0h1"/></symbol></svg>';

describe("injectTileSprite", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
        delete document.documentElement.dataset.tileSprite;
        delete document.documentElement.dataset.tileInksMixed;
    });

    test("a browser that cannot mix colours keeps plain inks and the root unmarked, so the standing shade stays a filter", () => {
        const inked = SPRITE.replace("<path", '<path fill="#b81219"');
        function inkAndMark(canMix: boolean): (boolean | string | null | undefined)[] {
            vi.stubGlobal("CSS", { supports: () => canMix });
            injectTileSprite(inked);
            return [
                document.querySelector("symbol path")?.getAttribute("fill"),
                document.documentElement.hasAttribute("data-tile-inks-mixed"),
            ];
        }

        expect(inkAndMark(true)).toEqual([
            expect.stringMatching(/^color-mix\(.*#b81219.*--tile-art-shade/u),
            true,
        ]);
        expect(inkAndMark(false)).toEqual(["#b81219", false]);
    });

    test("a later set's sprite replaces the earlier set's symbols", () => {
        injectTileSprite(SPRITE);
        injectTileSprite(SPRITE.replace("M0 0h1", "M0 0h2"));

        expect(
            Array.from(document.querySelectorAll("symbol#tile-1m path"), (path) =>
                path.getAttribute("d"),
            ),
        ).toEqual(["M0 0h2"]);
    });

    test("throws on markup with no tile symbol, such as an error page, and leaves the root unmarked", () => {
        expect(() => injectTileSprite("<html><body>Bad gateway</body></html>")).toThrow(
            "the tile sprite holds no tile symbol",
        );

        expect(document.body.childElementCount).toBe(0);
        expect(document.documentElement.dataset.tileSprite).toBeUndefined();
    });
});

const BODIES =
    '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"><symbol id="body-standing" viewBox="0 0 100 150"><rect width="100" height="150"/></symbol></svg>';

describe("injectTileBodies", () => {
    afterEach(() => {
        document.body.innerHTML = "";
    });

    test("puts the body symbols in a rendered zero-size sprite, so their gradients and masks paint through a use", () => {
        injectTileBodies(BODIES);

        const sprite = document.querySelector("symbol#body-standing")?.closest("svg");
        expect(sprite?.style.display).toBe("");
        expect(sprite?.style.width).toBe("0px");
        expect(sprite?.style.height).toBe("0px");
        expect(sprite?.getAttribute("aria-hidden")).toBe("true");
    });
});

describe("StandingTile", () => {
    function artOf(face: "1m" | "1p" | "5s"): Record<"bottom" | "top" | "width", number> {
        const el = renderTo(StandingTile(face, null));
        const box = el.querySelector("svg.tile__face");
        const art = box?.querySelector(`use[href="#tile-${face}"]`);
        const [boxTop, boxWidth, boxHeight] = ["y", "width", "height"].map((name) =>
            Number(box?.getAttribute(name)),
        );
        const [, viewTop = 0, viewWidth = 0, viewHeight = 0] = (box?.getAttribute("viewBox") ?? "")
            .split(" ")
            .map(Number);
        const across = boxWidth / viewWidth;
        const down = boxHeight / viewHeight;
        return {
            bottom: boxTop + (Number(art?.getAttribute("height")) - viewTop) * down,
            top: boxTop - viewTop * down,
            width: Number(art?.getAttribute("width")) * across,
        };
    }

    test("draws a man face's art larger than a pin face's, each below the body's crest and inside its height", () => {
        const man = artOf("1m");
        const pin = artOf("1p");

        expect(man.width).toBeGreaterThan(pin.width * 1.03);
        for (const art of [man, pin]) {
            expect(art.top).toBeGreaterThan(STANDING_BODY.ridge * 100);
            expect(art.bottom).toBeLessThan(STANDING_BODY.height * 100);
        }
    });

    test("starts a hand tile's corner label at the top of its front, above its art", () => {
        const el = renderTo(StandingTile("5s", "latin"));
        const box = el.querySelector("svg.tile__face");
        const [, viewTop = 0, , viewHeight = 0] = (box?.getAttribute("viewBox") ?? "")
            .split(" ")
            .map(Number);
        const [, labelTop] = labelCorner(el);
        const top = (labelTop - viewTop) * (Number(box?.getAttribute("height")) / viewHeight);

        expect(top).toBeGreaterThan(STANDING_BODY.frontStart * 100);
        expect(top).toBeLessThan(artOf("5s").top);
    });
});

function labelCorner(el: Element): [number, number] {
    const corner = el.querySelector(".tile__label")?.parentElement?.getAttribute("transform") ?? "";
    const { across = "NaN", down = "NaN" } =
        /translate\((?<across>[-\d.]+) (?<down>[-\d.]+)\)/.exec(corner)?.groups ?? {};
    return [Number(across), Number(down)];
}

describe("Tile", () => {
    test("spans a face's viewport over the whole body, so a corner label past the art box stays whole", () => {
        const el = renderTo(Tile("9m", "face", { labels: "latin" }));
        const body = el.querySelector("svg.tile__body");
        const face = el.querySelector("svg.tile__face");
        const [left = 0, , width = 0] = (face?.getAttribute("viewBox") ?? "")
            .split(" ")
            .map(Number);
        const [labelX] = labelCorner(el);

        expect(`0 0 ${face?.getAttribute("width")} ${face?.getAttribute("height")}`).toBe(
            body?.getAttribute("viewBox"),
        );
        expect(labelX).toBeGreaterThan(300);
        expect(labelX).toBeLessThan(left + width);
    });

    test("names its kind for the hand's hover to match, a red five with the ordinary one and a back none", () => {
        const kinds = [
            Tile("0p", "face"),
            StandingTile("5p"),
            Tile("7z", "face"),
            Tile("5p", "back"),
        ].map((tile) => renderTo(tile).querySelector<HTMLElement>(".tile")?.dataset.tileKind);

        expect(kinds).toEqual(["5p", "5p", "7z", undefined]);
    });
});

describe("Tile labels", () => {
    afterEach(() => {
        document.documentElement.lang = "";
        delete document.documentElement.dataset.tileLabels;
        delete document.documentElement.dataset.winds;
        localStorage.removeItem(TILE_LABELS_KEY);
        localStorage.removeItem(WIND_SCRIPT_KEY);
    });

    function labels(): (string | null)[] {
        return (["0p", "9s", "2z", "5z", "7z"] as const).map((face) => {
            const label = renderTo(Tile(face, "face")).querySelector(".tile__label");
            const onRed =
                label?.classList.contains("tile__label--on-red-art") === true ? " on red" : "";
            return label === null ? null : `${label.textContent}${onRed}`;
        });
    }

    test("come back on at the next page load once switched on, and stay off once switched off", () => {
        applyTileLabels(true);
        delete document.documentElement.dataset.tileLabels;
        restoreTileLabels();
        expect(labels()).toEqual(["5 on red", "9", "S", "Wh", "R on red"]);

        applyTileLabels(false);
        restoreTileLabels();

        expect(labels()).toEqual([null, null, null, null, null]);
    });
});

describe("spokenTileName", () => {
    afterEach(() => {
        document.documentElement.lang = "";
        vi.restoreAllMocks();
    });

    test.each([
        ["en", "5-pin"],
        ["ja", "ウーピン"],
        ["ru", "пятёрка пин"],
    ])("speaks every tile face in %s without the generic fallback", (locale, fivePin) => {
        document.documentElement.lang = locale;
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const names = TILE_FACES.map(spokenTileName);

        expect(names).not.toContain(t("tile.unknown"));
        expect(new Set(names).size).toBe(TILE_FACES.length);
        expect(spokenTileName("5p")).toBe(fivePin);
        expect(report).not.toHaveBeenCalled();
    });
});
