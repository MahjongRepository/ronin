import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { WIND_SCRIPT_KEY, applyWindScript } from "@/shared/i18n";
import { applyBoardAppearanceChange } from "@/shared/lib";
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
});
