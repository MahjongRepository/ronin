import {
    UNEVEN_TILES_KEY,
    pageUnevenTiles,
    restoreBoardAppearance,
} from "@ronin/shared/board-appearance";
import { applyBoardAppearanceChange } from "@ronin/shared/board-colours";
import { BoardSettings } from "@ronin/shared/board-settings";
import { applyTileSet } from "@ronin/shared/tile-set";
import { applyWindScript } from "@ronin/shared/winds";
import { nothing, render } from "lit-html";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

const mounted: HTMLElement[] = [];

afterEach(() => {
    for (const host of mounted.splice(0)) {
        render(nothing, host);
        host.remove();
    }
});

function mountRows(): HTMLElement {
    const host = document.createElement("div");
    host.className = "settings";
    document.body.append(host);
    mounted.push(host);

    function draw(): void {
        render(
            BoardSettings({
                onBoardAppearance: (change) => {
                    applyBoardAppearanceChange(change);
                    draw();
                },
                onWinds: (script) => {
                    applyWindScript(script);
                    draw();
                },
            }),
            host,
        );
    }

    draw();
    return host;
}

class PendingImage extends EventTarget {
    static readonly made: PendingImage[] = [];
    src = "";

    constructor() {
        super();
        PendingImage.made.push(this);
    }
}

function stubPendingImages(): void {
    PendingImage.made.length = 0;
    vi.stubGlobal("Image", PendingImage);
    onTestFinished(() => {
        vi.unstubAllGlobals();
        applyBoardAppearanceChange({ setting: "tableImage", value: null });
    });
}

async function settle(image: PendingImage | undefined, outcome: "load" | "error"): Promise<void> {
    image?.dispatchEvent(new Event(outcome));
    await vi.waitFor(() => Promise.resolve());
}

function submitImage(host: HTMLElement, url: string): void {
    const input = host.querySelector<HTMLInputElement>(".board-image__url");
    if (input === null) {
        throw new Error("no table image field");
    }
    input.value = url;
    input.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" }),
    );
}

function editImage(host: HTMLElement, url: string): void {
    const input = host.querySelector<HTMLInputElement>(".board-image__url");
    if (input === null) {
        throw new Error("no table image field");
    }
    input.value = url;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" }),
    );
}

interface ImageState {
    readonly shown: string;
    readonly stored: string | null;
    readonly applyDisabled: boolean | undefined;
    readonly errors: readonly (string | undefined)[];
    readonly preview: string | null | undefined;
    readonly removable: boolean;
}

function imageState(host: HTMLElement): ImageState {
    return {
        applyDisabled: host.querySelector<HTMLButtonElement>(".board-image__apply")?.disabled,
        errors: Array.from(
            host.querySelectorAll<HTMLElement>(".board-image__error:not([hidden])"),
            (error) => error.dataset.error,
        ),
        preview: host
            .querySelector('.board-image__preview[referrerpolicy="no-referrer"]')
            ?.getAttribute("src"),
        removable: host.querySelector(".board-image__remove") !== null,
        shown: document.documentElement.style.getPropertyValue("--ronin-table-image"),
        stored: localStorage.getItem("ronin.v2.table-image"),
    };
}

const NO_IMAGE: ImageState = {
    applyDisabled: true,
    errors: [],
    preview: undefined,
    removable: false,
    shown: "",
    stored: null,
};

function tableColourLocked(host: HTMLElement): boolean[] {
    return Array.from(
        host.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
            '[data-setting="tableColour"] :is(button, input)',
        ),
        (control) => control.disabled,
    );
}

function resetBoard(host: HTMLElement): void {
    host.querySelector<HTMLElement>(".settings__reset")?.click();
}

function pressedTileSets(host: HTMLElement): string[] {
    return Array.from(
        host.querySelectorAll<HTMLElement>('[data-tile-set][aria-pressed="true"]'),
        (option) => option.dataset.tileSet ?? "",
    );
}

describe("BoardSettings", () => {
    it("clears a failed image's message and a pending image's busy Apply on reset", async () => {
        stubPendingImages();
        const host = mountRows();
        submitImage(host, "https://example.com/broken.jpg");
        await settle(PendingImage.made[0], "error");

        resetBoard(host);
        const afterFailure = imageState(host);
        submitImage(host, "https://example.com/slow.jpg");
        resetBoard(host);
        await settle(PendingImage.made[1], "load");

        expect(afterFailure.errors).toEqual([]);
        expect(imageState(host).applyDisabled).toBe(false);
    });

    it("lays discards unevenly only once the player asks for it, on every later page until a reset", () => {
        onTestFinished(() => localStorage.removeItem(UNEVEN_TILES_KEY));
        restoreBoardAppearance();
        const unasked = pageUnevenTiles();
        const host = mountRows();
        host.querySelector<HTMLElement>('[data-setting="unevenTiles"] [role="switch"]')?.click();
        document.documentElement.removeAttribute("data-uneven-tiles");
        restoreBoardAppearance();
        const nextPage = pageUnevenTiles();
        resetBoard(host);
        restoreBoardAppearance();

        expect(unasked).toBe(false);
        expect(nextPage).toBe(true);
        expect(pageUnevenTiles()).toBe(false);
    });

    it("marks Ronin pressed again when a failed FluffyStuff load hands the choice back, with no redraw", () => {
        onTestFinished(() => localStorage.removeItem("ronin.v2.tile-set"));
        const host = mountRows();
        host.querySelector<HTMLElement>('[data-tile-set="fluffy-stuff"]')?.click();
        const picked = pressedTileSets(host);
        applyTileSet("ronin");

        expect(picked).toEqual(["fluffy-stuff"]);
        expect(pressedTileSets(host)).toEqual(["ronin"]);
    });

    it("applies a table image only once it has loaded, and keeps the table when one fails to load", async () => {
        stubPendingImages();
        const host = mountRows();

        submitImage(host, "https://example.com/felt.jpg");
        const loading = imageState(host);
        const lockedWhileLoading = tableColourLocked(host);
        await settle(PendingImage.made[0], "load");
        const loaded = imageState(host);
        const lockedOnceLoaded = tableColourLocked(host);
        submitImage(host, "https://example.com/missing.jpg");
        await settle(PendingImage.made[1], "error");
        const missing = imageState(host);
        submitImage(host, "example.com/felt.jpg");
        await vi.waitFor(() => expect(imageState(host).errors).toEqual(["not_https"]));

        const felt: ImageState = {
            applyDisabled: false,
            errors: [],
            preview: "https://example.com/felt.jpg",
            removable: true,
            shown: 'url("https://example.com/felt.jpg")',
            stored: '"https://example.com/felt.jpg"',
        };
        expect(loading).toEqual(NO_IMAGE);
        expect(lockedWhileLoading).toEqual(Array(6).fill(false));
        expect(loaded).toEqual(felt);
        expect(lockedOnceLoaded).toEqual(Array(6).fill(true));
        expect(missing).toEqual({ ...felt, errors: ["not_image"] });
        expect(imageState(host)).toEqual({ ...felt, errors: ["not_https"] });
    });

    it("drops a slow load once the address is edited and loads the edited one on Enter", async () => {
        stubPendingImages();
        const host = mountRows();

        submitImage(host, "https://example.com/slow.jpg");
        editImage(host, "https://example.com/edited.jpg");
        const editing = imageState(host);
        await settle(PendingImage.made[0], "load");
        const afterSlow = imageState(host);
        await settle(PendingImage.made[1], "load");

        expect(editing).toEqual(NO_IMAGE);
        expect(afterSlow).toEqual(NO_IMAGE);
        expect(imageState(host)).toEqual({
            applyDisabled: false,
            errors: [],
            preview: "https://example.com/edited.jpg",
            removable: true,
            shown: 'url("https://example.com/edited.jpg")',
            stored: '"https://example.com/edited.jpg"',
        });
        expect(host.querySelector<HTMLInputElement>(".board-image__url")?.value).toBe(
            "https://example.com/edited.jpg",
        );
    });
});
