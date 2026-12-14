import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { WIND_SCRIPT_KEY, applyWindScript } from "@/shared/i18n";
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

function plateWinds(host: HTMLElement): string[] {
    return [...host.querySelectorAll(".board-center__wind")].map((wind) => wind.textContent ?? "");
}

function hold(host: HTMLElement, type: "pointerdown" | "pointerup"): void {
    host.querySelector(".board-preview__hold")?.dispatchEvent(
        new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1 }),
    );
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

async function customizeEverySetting(host: HTMLElement): Promise<void> {
    host.querySelector<HTMLElement>('.game-menu__winds-option[data-script="kanji"]')?.click();
    host.querySelector<HTMLElement>(
        '.board-tile-set__option[data-tile-set="fluffy-stuff"]',
    )?.click();
    applyBoardAppearanceChange({ setting: "backColour", value: "#123456" });
    applyBoardAppearanceChange({ setting: "tablePattern", value: "flowers" });
    submitImage(host, "https://example.com/felt.jpg");
    await settle(PendingImage.made[0], "load");
    const field = host.querySelector<HTMLInputElement>(".board-image__url");
    if (field !== null) {
        field.value = "https://example.com/draft.jpg";
    }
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

function modalHidden(host: HTMLElement): boolean {
    return host.querySelector(".board-preview--held") !== null;
}

describe("board preview", () => {
    it("redraws the plates' winds in the script picked in its modal", () => {
        onTestFinished(() => {
            delete document.documentElement.dataset.winds;
            localStorage.removeItem(WIND_SCRIPT_KEY);
        });
        const host = mountPage();
        const before = plateWinds(host);

        host.querySelector<HTMLElement>('.game-menu__winds-option[data-script="kanji"]')?.click();

        expect([before.toSorted(), plateWinds(host).toSorted()]).toEqual([
            ["E", "N", "S", "W"],
            ["北", "南", "東", "西"],
        ]);
    });

    it("resets every board setting to its default, image draft included", async () => {
        stubPendingImages();
        const host = mountPage();
        await customizeEverySetting(host);

        host.querySelector<HTMLElement>(".board-reset")?.click();

        const root = document.documentElement;
        expect([
            plateWinds(host).toSorted(),
            root.style.getPropertyValue("--ronin-back"),
            root.dataset.tablePattern,
            root.dataset.tileSet,
            localStorage.getItem("ronin.v2.tile-set"),
            ...imageState(host).slice(0, 2),
            host.querySelector<HTMLInputElement>(".board-image__url")?.value,
        ]).toEqual([["E", "N", "S", "W"], "", "seats", "ronin", '"ronin"', "", null, ""]);
    });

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

    it("hides the modal while its hold button is held and restores it on release", () => {
        const host = mountPage();

        hold(host, "pointerdown");
        const whileHeld = [modalHidden(host), host.querySelector(".board-preview__hold") !== null];
        hold(host, "pointerup");

        expect([whileHeld, modalHidden(host)]).toEqual([[true, true], false]);
    });

    it("sends Shift+Tab from the dialog as it opens to Done", async () => {
        const host = mountPage();
        await Promise.resolve();
        const openedOnDialog = document.activeElement?.getAttribute("role") === "dialog";

        document.activeElement?.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, key: "Tab", shiftKey: true }),
        );

        expect([openedOnDialog, document.activeElement]).toEqual([
            true,
            host.querySelector(".board-preview__done"),
        ]);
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
