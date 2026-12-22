import { html, render } from "lit-html";
import { describe, expect, it } from "vitest";

import { type BoardCallouts, type BoardStickers } from "@/entities/table/model/board-types";
import { type BoardNotice } from "@/entities/table/ui/board-notices";
import { GameBoard } from "@/entities/table/ui/game-board";

function showHeldPanel(host: HTMLElement, holdMs: number | null): void {
    render(
        GameBoard({
            debug: false,
            overlay: html`<p>Result</p>`,
            overlayHoldMs: holdMs,
            state: null,
        }),
        host,
    );
}

describe("GameBoard announcements", () => {
    const FACES: BoardNotice = { id: "faces", text: "Tile images did not load", tone: "warning" };
    const REFUSED: BoardNotice = { id: "refused", text: "That move was refused", tone: "warning" };
    const PON: BoardCallouts = {
        announced: true,
        items: [{ kind: "pon", label: "Pon", position: "top" }],
        key: "call-2",
    };

    function draw(
        host: HTMLElement,
        notices: readonly BoardNotice[],
        callouts: BoardCallouts | null,
    ): void {
        render(
            GameBoard({
                callouts,
                debug: false,
                notices,
                state: null,
            }),
            host,
        );
    }

    /** What a screen reader hears from the board's live regions: the text each change adds. */
    async function heardWhile(host: HTMLElement, change: () => void): Promise<string[]> {
        const heard: string[] = [];
        const observer = new MutationObserver((records) => {
            for (const record of records) {
                heard.push(...[...record.addedNodes].map((node) => node.textContent?.trim() ?? ""));
            }
        });
        for (const region of host.querySelectorAll("[aria-live]")) {
            observer.observe(region, { characterData: true, childList: true, subtree: true });
        }
        change();
        await Promise.resolve();
        observer.disconnect();
        return heard.filter((text) => text !== "");
    }

    it("reads each notice and each showing of calls once: a redraw reads nothing, a new one only its own words", async () => {
        const host = document.createElement("div");
        draw(host, [FACES], null);
        const redrawn = await heardWhile(host, () => draw(host, [FACES], null));
        const added = await heardWhile(host, () => draw(host, [FACES, REFUSED], PON));
        const again = await heardWhile(host, () => draw(host, [FACES, REFUSED], PON));

        expect(redrawn).toEqual([]);
        expect(added).toEqual(["That move was refused", "Pon"]);
        expect(again).toEqual([]);
        expect(host.querySelector(".board-notices [aria-live]")).toBeNull();
        expect(host.querySelector(".board-callouts")?.getAttribute("aria-hidden")).toBe("true");
        const regions = [...host.querySelectorAll("[aria-live]")];
        expect(regions).toHaveLength(2);
        for (const region of regions) {
            expect(region.getAttribute("role")).toBeNull();
            expect(region.getAttribute("aria-atomic")).toBe("false");
            expect(region.getAttribute("aria-relevant")).toBe("additions");
        }
    });
});

describe("GameBoard callouts", () => {
    const STICKERS: BoardStickers = [
        {
            character: "yuki",
            face: "Σ(°ロ°)",
            key: "1-500",
            label: "Whoa!",
            lateMs: 1200,
            position: "right",
        },
    ];

    function renderCallouts(
        callouts: BoardCallouts,
        host: HTMLElement = document.createElement("div"),
    ): HTMLElement {
        render(
            GameBoard({
                callouts,
                debug: false,
                overlay: html`<p>Result</p>`,
                state: null,
                stickers: STICKERS,
            }),
            host,
        );
        return host;
    }

    const PON: BoardCallouts = {
        announced: true,
        items: [{ kind: "pon", label: "Pon", position: "top" }],
        key: "call-2",
    };

    it("draws a new showing afresh, so its animation replays, and keeps the element and a sticker through a redraw", () => {
        const host = renderCallouts(PON);
        const first = host.querySelector(".board-callout");
        const sticker = host.querySelector(".board-sticker");
        renderCallouts(PON, host);
        const redrawn = host.querySelector(".board-callout");
        renderCallouts({ ...PON, key: "call-3" }, host);

        expect(redrawn).toBe(first);
        expect(host.querySelector(".board-callout")).not.toBe(first);
        expect(host.querySelector(".board-sticker")).toBe(sticker);
    });

    it("decides a panel's opening delay on its first showing alone, never restarting or adding it later", () => {
        const held = document.createElement("div");
        const open = document.createElement("div");
        showHeldPanel(held, 0);
        const panel = held.querySelector<HTMLElement>(".board-overlay--held");
        for (const [host, holdMs] of [
            [held, 1500],
            [held, null],
            [open, null],
            [open, 1500],
        ] as const) {
            showHeldPanel(host, holdMs);
        }

        expect(panel).not.toBeNull();
        expect(held.querySelector(".board-overlay--held")).toBe(panel);
        expect(panel?.style.getPropertyValue("--overlay-hold-ms")).toBe("0ms");
        expect(open.querySelector(".board-overlay--held")).toBeNull();
    });

    it("counts a held panel as waiting only until it starts to show, and lets its hold go once it has run, so a board hidden and shown again never holds it twice", () => {
        const held = document.createElement("div");
        showHeldPanel(held, 1500);
        const panel = held.querySelector(".board-overlay--held");
        expect(held.querySelector(".board-overlay--waiting")).toBe(panel);
        panel?.dispatchEvent(
            new AnimationEvent("animationstart", { animationName: "overlay-held" }),
        );
        expect(held.querySelector(".board-overlay--waiting")).toBeNull();
        expect(held.querySelector(".board-overlay--held")).toBe(panel);
        panel?.dispatchEvent(new AnimationEvent("animationend", { animationName: "overlay-held" }));

        expect(panel).not.toBeNull();
        expect(held.querySelector(".board-overlay--held")).toBeNull();
    });

    it("keeps a panel hidden mid-wait held, and never holds one again that was hidden while it faded in", () => {
        const held = document.createElement("div");
        showHeldPanel(held, 1500);
        const panel = held.querySelector(".board-overlay--held");
        function animate(type: string): void {
            panel?.dispatchEvent(new AnimationEvent(type, { animationName: "overlay-held" }));
        }
        animate("animationcancel");
        expect(held.querySelector(".board-overlay--held.board-overlay--waiting")).toBe(panel);
        animate("animationstart");
        animate("animationcancel");

        expect(panel).not.toBeNull();
        expect(held.querySelector(".board-overlay--held")).toBeNull();
    });
});
