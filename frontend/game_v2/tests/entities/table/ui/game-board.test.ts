import { html, render } from "lit-html";
import { describe, expect, it } from "vitest";

import { tableStateToDisplayState } from "@/entities/table/lib/board-mapper";
import { type BoardCallouts, type BoardStickers } from "@/entities/table/model/board-types";
import {
    createInitialPlayerState,
    createInitialTableState,
} from "@/entities/table/model/initial-state";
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

function renderDealtBoard(reveal: "all" | "bottom" = "all"): HTMLElement {
    const players = [0, 1, 2, 3].map((seat) => ({
        ...createInitialPlayerState({ isAiPlayer: false, name: `P${seat}`, score: 25_000, seat }),
        tiles: Array.from({ length: 13 }, (_unused, index) => seat * 32 + index),
    }));
    const state = tableStateToDisplayState(
        { ...createInitialTableState(), players },
        { bottomSeat: 0, reveal },
    );
    const host = document.createElement("div");
    render(GameBoard({ debug: false, state }), host);
    return host;
}

function renderBoard(): HTMLElement {
    const players = [0, 1, 2, 3].map((seat) => ({
        ...createInitialPlayerState({
            isAiPlayer: false,
            name: `P${seat}`,
            score: 25_000 + 1000 * seat,
            seat,
        }),
        isRiichi: seat === 3,
    }));
    const table = {
        ...createInitialTableState(),
        dealerSeat: 1,
        doraIndicators: [0],
        honbaSticks: 2,
        players,
        riichiSticks: 1,
        tilesRemaining: 34,
    };
    const state = tableStateToDisplayState(table, { bottomSeat: 0, reveal: "bottom" });
    const host = document.createElement("div");
    render(GameBoard({ debug: false, state }), host);
    return host;
}

function texts(host: HTMLElement, selector: string): (string | undefined)[] {
    return [...host.querySelectorAll(selector)].map((element) => element.textContent?.trim());
}

describe("GameBoard centre and dora", () => {
    it("gives each seat its wind and score in hundreds on its side of the centre, its differences beside, and its riichi stick", () => {
        const host = renderBoard();
        expect(texts(host, ".board-center__wind")).toEqual(["N", "E", "S", "W"]);
        expect(texts(host, ".board-center__seat--dealer .board-center__wind")).toEqual(["E"]);
        expect(texts(host, ".board-center__score")).toEqual(["25000", "26000", "27000", "28000"]);
        expect(
            texts(host, ".board-center__seat--bottom .board-center__score .board-center__hundreds"),
        ).toEqual(["00"]);
        expect(texts(host, ".board-center__seat--left .board-center__diff--bottom")).toEqual([
            "+3000",
        ]);
        expect(
            host.querySelectorAll(".board-center__riichi:not(.board-center__riichi--none)"),
        ).toHaveLength(1);
        expect(
            host.querySelector(".board-center__seat--left .board-center__riichi--none"),
        ).toBeNull();
    });

    it("shows the dora indicators turned so far, a back in each of the five slots still to turn, and counts the wall and sticks in the centre", () => {
        const host = renderBoard();
        const slots = [...host.querySelectorAll(".board-dora__tile .tile")];
        expect(slots.map((tile) => tile.classList.contains("tile-back"))).toEqual([
            false,
            true,
            true,
            true,
            true,
        ]);
        expect(
            texts(host, ".board-center__count").map((text) => text?.replaceAll(/\s+/gu, " ")),
        ).toEqual(["Wall 34", "Honba 2", "Riichi sticks 1"]);
    });
});

describe("GameBoard hands", () => {
    it("stands only the bottom seat's face tiles, every opponent's shown hand lying", () => {
        const host = renderDealtBoard();

        expect(host.querySelectorAll(".board-local .hand .tile--standing")).toHaveLength(13);
        expect(host.querySelectorAll(".board-strip .hand .tile:not(.tile-back)")).toHaveLength(39);
        expect(host.querySelectorAll(".board-strip .tile--standing")).toHaveLength(0);
        expect(host.querySelector(".board-strip--top-hand.board-strip--revealed")).not.toBeNull();
    });

    it("keeps the top hand's host unrevealed while its tiles are backs", () => {
        const host = renderDealtBoard("bottom");

        expect(host.querySelectorAll(".board-strip--top-hand .tile-back")).toHaveLength(13);
        expect(host.querySelector(".board-strip--top-hand.board-strip--revealed")).toBeNull();
    });
});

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
        expect([
            host.querySelector(".board-notices [aria-live]"),
            host.querySelector(".board-callouts")?.getAttribute("aria-hidden"),
            ...[...host.querySelectorAll("[aria-live]")].map((region) =>
                ["role", "aria-atomic", "aria-relevant"].map((name) => region.getAttribute(name)),
            ),
        ]).toEqual([null, "true", [null, "false", "additions"], [null, "false", "additions"]]);
    });
});

describe("GameBoard callouts", () => {
    const STICKERS: BoardStickers = [
        {
            character: "yuki",
            face: "٩(◕‿◕)۶",
            key: "1-500",
            label: "Yay!",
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

    it("draws a new showing afresh, so its animation replays, and keeps the element through a redraw", () => {
        const host = renderCallouts(PON);
        const first = host.querySelector(".board-callout");
        const sticker = host.querySelector(".board-sticker");
        renderCallouts(PON, host);
        const redrawn = host.querySelector(".board-callout");
        renderCallouts({ ...PON, key: "call-3" }, host);

        expect([
            first?.textContent?.trim(),
            first?.classList.contains("board-callout--top"),
        ]).toEqual(["Pon", true]);
        expect(redrawn).toBe(first);
        expect(host.querySelector(".board-callout")).not.toBe(first);
        expect([
            ...["role", "aria-label", "dir", "class", "style"].map((name) =>
                sticker?.getAttribute(name),
            ),
            host.querySelector(".board-sticker") === sticker,
        ]).toEqual([
            "img",
            "Yay!",
            "ltr",
            "sticker-card sticker-card--yuki board-sticker board-sticker--right",
            "--sticker-delay: -1200ms",
            true,
        ]);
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
        expect([
            held.querySelector(".board-overlay--held") === panel,
            panel?.style.getPropertyValue("--overlay-hold-ms"),
        ]).toEqual([true, "0ms"]);
        expect(open.querySelector(".board-overlay--held")).toBeNull();
    });

    it("lets a panel's hold go once it has run, so a board hidden and shown again never holds it twice", () => {
        const held = document.createElement("div");
        showHeldPanel(held, 1500);
        const panel = held.querySelector(".board-overlay--held");
        panel?.dispatchEvent(new AnimationEvent("animationend", { animationName: "overlay-held" }));

        expect([panel === null, held.querySelector(".board-overlay--held")]).toEqual([false, null]);
    });
});
