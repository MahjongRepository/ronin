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

function imageState(host: HTMLElement): unknown[] {
    return [
        document.documentElement.style.getPropertyValue("--ronin-table-image"),
        localStorage.getItem("ronin.v2.table-image"),
        host.querySelector<HTMLButtonElement>(".board-image__apply")?.disabled,
        host.querySelector<HTMLElement>(".board-image__error")?.hidden,
        host.querySelector(".board-image__remove") !== null,
    ];
}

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
        const [, , , afterFailure] = imageState(host);
        submitImage(host, "https://example.com/slow.jpg");
        resetBoard(host);
        await settle(PendingImage.made[1], "load");

        expect([afterFailure, imageState(host)[2]]).toEqual([true, false]);
    });

    it("marks Ronin pressed again when a failed FluffyStuff load hands the choice back, with no redraw", () => {
        onTestFinished(() => localStorage.removeItem("ronin.v2.tile-set"));
        const host = mountPage();
        host.querySelector<HTMLElement>(
            '.board-tile-set__option[data-tile-set="fluffy-stuff"]',
        )?.click();
        const picked = pressedTileSets(host);
        applyTileSet("ronin");

        expect([picked, pressedTileSets(host)]).toEqual([["fluffy-stuff"], ["ronin"]]);
    });

    it("applies a table image only once it has loaded, and keeps the table when one fails to load", async () => {
        stubPendingImages();
        const host = mountPage();

        submitImage(host, "https://example.com/felt.jpg");
        const loading = [...imageState(host), tableColourLocked(host)];
        await settle(PendingImage.made[0], "load");
        const loaded = [...imageState(host), tableColourLocked(host)];
        submitImage(host, "https://example.com/missing.jpg");
        await settle(PendingImage.made[1], "error");

        expect([loading, loaded, imageState(host)]).toEqual([
            ["", null, true, true, false, Array(6).fill(false)],
            [
                'url("https://example.com/felt.jpg")',
                '"https://example.com/felt.jpg"',
                false,
                true,
                true,
                Array(6).fill(true),
            ],
            [
                'url("https://example.com/felt.jpg")',
                '"https://example.com/felt.jpg"',
                false,
                false,
                true,
            ],
        ]);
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

        expect([editing, afterSlow]).toEqual([
            ["", null, true, true, false],
            ["", null, true, true, false],
        ]);
        expect([
            ...imageState(host),
            host.querySelector<HTMLInputElement>(".board-image__url")?.value,
        ]).toEqual([
            'url("https://example.com/edited.jpg")',
            '"https://example.com/edited.jpg"',
            false,
            true,
            true,
            "https://example.com/edited.jpg",
        ]);
    });

    it("applies nothing from a load that finishes after the page is gone", async () => {
        stubPendingImages();
        const host = mountPage();

        submitImage(host, "https://example.com/late.jpg");
        mounted.at(-1)?.dispose();
        await settle(PendingImage.made[0], "load");

        expect([
            document.documentElement.style.getPropertyValue("--ronin-table-image"),
            localStorage.getItem("ronin.v2.table-image"),
            host.childElementCount,
        ]).toEqual(["", null, 0]);
    });
});
