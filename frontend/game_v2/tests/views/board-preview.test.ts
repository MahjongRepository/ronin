import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { applyWindScript } from "@/shared/i18n";
import { applyBoardAppearanceChange, applyTileSet } from "@/shared/lib";
import { mountBoardPreview } from "@/views/board-preview";

const mounted: { readonly host: HTMLElement; readonly dispose: () => void }[] = [];

afterEach(() => {
    for (const page of mounted.splice(0)) {
        page.dispose();
        page.host.remove();
    }
});

function mountPage(): HTMLElement {
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = mountBoardPreview(host, {
        setBoardAppearance: applyBoardAppearanceChange,
        setWinds: applyWindScript,
    });
    mounted.push({ dispose, host });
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
    readonly errorHidden: HTMLElement["hidden"] | undefined;
    readonly removable: boolean;
}

function imageState(host: HTMLElement): ImageState {
    return {
        applyDisabled: host.querySelector<HTMLButtonElement>(".board-image__apply")?.disabled,
        errorHidden: host.querySelector<HTMLElement>(".board-image__error")?.hidden,
        removable: host.querySelector(".board-image__remove") !== null,
        shown: document.documentElement.style.getPropertyValue("--ronin-table-image"),
        stored: localStorage.getItem("ronin.v2.table-image"),
    };
}

const NO_IMAGE: ImageState = {
    applyDisabled: true,
    errorHidden: true,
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
    host.querySelector<HTMLElement>(".board-reset")?.click();
}

function pressedTileSets(host: HTMLElement): string[] {
    return Array.from(
        host.querySelectorAll<HTMLElement>('.board-tile-set__option[aria-pressed="true"]'),
        (option) => option.dataset.tileSet ?? "",
    );
}

describe("board preview", () => {
    it("clears a failed image's message and a pending image's busy Apply on reset", async () => {
        stubPendingImages();
        const host = mountPage();
        submitImage(host, "https://example.com/broken.jpg");
        await settle(PendingImage.made[0], "error");

        resetBoard(host);
        const afterFailure = imageState(host);
        submitImage(host, "https://example.com/slow.jpg");
        resetBoard(host);
        await settle(PendingImage.made[1], "load");

        expect(afterFailure.errorHidden).toBe(true);
        expect(imageState(host).applyDisabled).toBe(false);
    });

    it("marks Ronin pressed again when a failed FluffyStuff load hands the choice back, with no redraw", () => {
        onTestFinished(() => localStorage.removeItem("ronin.v2.tile-set"));
        const host = mountPage();
        host.querySelector<HTMLElement>(
            '.board-tile-set__option[data-tile-set="fluffy-stuff"]',
        )?.click();
        const picked = pressedTileSets(host);
        applyTileSet("ronin");

        expect(picked).toEqual(["fluffy-stuff"]);
        expect(pressedTileSets(host)).toEqual(["ronin"]);
    });

    it("applies a table image only once it has loaded, and keeps the table when one fails to load", async () => {
        stubPendingImages();
        const host = mountPage();

        submitImage(host, "https://example.com/felt.jpg");
        const loading = imageState(host);
        const lockedWhileLoading = tableColourLocked(host);
        await settle(PendingImage.made[0], "load");
        const loaded = imageState(host);
        const lockedOnceLoaded = tableColourLocked(host);
        submitImage(host, "https://example.com/missing.jpg");
        await settle(PendingImage.made[1], "error");

        const felt: ImageState = {
            applyDisabled: false,
            errorHidden: true,
            removable: true,
            shown: 'url("https://example.com/felt.jpg")',
            stored: '"https://example.com/felt.jpg"',
        };
        expect(loading).toEqual(NO_IMAGE);
        expect(lockedWhileLoading).toEqual(Array(6).fill(false));
        expect(loaded).toEqual(felt);
        expect(lockedOnceLoaded).toEqual(Array(6).fill(true));
        expect(imageState(host)).toEqual({ ...felt, errorHidden: false });
    });

    it("drops a slow load once the address is edited and loads the edited one on Enter", async () => {
        stubPendingImages();
        const host = mountPage();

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
            errorHidden: true,
            removable: true,
            shown: 'url("https://example.com/edited.jpg")',
            stored: '"https://example.com/edited.jpg"',
        });
        expect(host.querySelector<HTMLInputElement>(".board-image__url")?.value).toBe(
            "https://example.com/edited.jpg",
        );
    });

    it("applies nothing from a load that finishes after the page is gone", async () => {
        stubPendingImages();
        const host = mountPage();

        submitImage(host, "https://example.com/late.jpg");
        mounted.at(-1)?.dispose();
        await settle(PendingImage.made[0], "load");

        expect(document.documentElement.style.getPropertyValue("--ronin-table-image")).toBe("");
        expect(localStorage.getItem("ronin.v2.table-image")).toBeNull();
        expect(host.childElementCount).toBe(0);
    });
});
