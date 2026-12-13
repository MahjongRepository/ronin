import { afterEach, describe, expect, it, vi } from "vitest";

import {
    applyTableImage,
    normalizeTableImage,
    pageTableImage,
    preloadTableImage,
    restoreTableImage,
} from "@/shared/lib";

const KEY = "ronin.v2.table-image";

function pendingImages(): {
    readonly made: HTMLImageElement[];
    readonly create: () => HTMLImageElement;
} {
    const made: HTMLImageElement[] = [];
    return {
        create: () => {
            const image = document.createElement("img");
            made.push(image);
            return image;
        },
        made,
    };
}

function shown(): string {
    return document.documentElement.style.getPropertyValue("--ronin-table-image");
}

describe("table image", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        applyTableImage(null);
        document.documentElement.removeAttribute("style");
        localStorage.clear();
    });

    it("accepts only an https address, serialized with its quotes escaped", () => {
        expect(
            [
                "http://example.com/a.jpg",
                "data:image/png;base64,AAAA",
                "ftp://example.com/a.jpg",
                "//example.com/a.jpg",
                "https://user:secret@example.com/a.jpg",
                "https://user@example.com/a.jpg",
                "not a url",
            ].map(normalizeTableImage),
        ).toEqual([null, null, null, null, null, null, null]);
        expect(normalizeTableImage(' https://example.com/a b".jpg ')).toBe(
            "https://example.com/a%20b%22.jpg",
        );
    });

    it("shows and stores an image, restores it after a reload and clears both on remove", () => {
        applyTableImage("https://example.com/felt.jpg");
        const applied = [shown(), localStorage.getItem(KEY)];
        document.documentElement.removeAttribute("style");

        restoreTableImage();
        const restored = shown();
        applyTableImage(null);

        expect(applied).toEqual([
            'url("https://example.com/felt.jpg")',
            '"https://example.com/felt.jpg"',
        ]);
        expect(restored).toBe('url("https://example.com/felt.jpg")');
        expect([shown(), localStorage.getItem(KEY)]).toEqual(["", null]);
    });

    it("loads, stores and shows one escaped address when a backslash or a quote reaches it, the host's included", async () => {
        const images = pendingImages();
        const raw = String.raw`https://exa"mple.com/a.jpg?x=\"#y"`;
        const safe = "https://exa%22mple.com/a.jpg?x=%5C%22#y%22";

        const loading = preloadTableImage(raw, images.create);
        images.made[0]?.dispatchEvent(new Event("load"));
        const outcome = await loading;
        applyTableImage(raw);

        expect([
            images.made[0]?.getAttribute("src"),
            outcome,
            JSON.parse(localStorage.getItem(KEY) ?? "null"),
            shown(),
        ]).toEqual([safe, { href: safe, kind: "loaded" }, safe, `url("${safe}")`]);
    });

    it("reports the image shown even when storage refuses to keep it", () => {
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new DOMException("full", "QuotaExceededError");
        });

        applyTableImage("https://example.com/felt.jpg");

        expect([pageTableImage(), shown()]).toEqual([
            "https://example.com/felt.jpg",
            'url("https://example.com/felt.jpg")',
        ]);
    });

    it("reports a load that a newer load or a removal overtook as superseded", async () => {
        const images = pendingImages();
        const first = preloadTableImage("https://example.com/a.jpg", images.create);
        const second = preloadTableImage("https://example.com/b.jpg", images.create);
        images.made[1]?.dispatchEvent(new Event("load"));
        images.made[0]?.dispatchEvent(new Event("load"));
        const third = preloadTableImage("https://example.com/c.jpg", images.create);
        applyTableImage(null);
        images.made[2]?.dispatchEvent(new Event("error"));

        expect(await Promise.all([first, second, third])).toEqual([
            { kind: "superseded" },
            { href: "https://example.com/b.jpg", kind: "loaded" },
            { kind: "superseded" },
        ]);
        expect(images.made.map((image) => image.referrerPolicy)).toEqual([
            "no-referrer",
            "no-referrer",
            "no-referrer",
        ]);
    });

    it("applies nothing from a stored address that is not https", () => {
        localStorage.setItem(KEY, '"http://example.com/felt.jpg"');

        restoreTableImage();

        expect(shown()).toBe("");
    });
});
