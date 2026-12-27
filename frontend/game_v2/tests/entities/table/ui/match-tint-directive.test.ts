import { html, render } from "lit-html";
import { expect, it, vi } from "vitest";

import { markPointedKinds } from "@/entities/table/ui/match-tint-directive";
import { Hand, type HandTile } from "@/entities/tile";

it("marks the board with the kind of the hand tile a tap lifts, a red five as its ordinary one, until it is put down", async () => {
    const host = document.createElement("div");
    async function matchAfter(tiles: readonly HandTile[]): Promise<string | undefined> {
        render(
            html`<div class="game-board" ${markPointedKinds()}>
                <div class="board-local">${Hand({ standing: true, tiles })}</div>
            </div>`,
            host,
        );
        await Promise.resolve();
        return host.querySelector<HTMLElement>(".game-board")?.dataset.match;
    }
    const nine: HandTile = { face: "9m", show: "face", tileId: 32 };
    const redFive: HandTile = { face: "0p", show: "face", tileId: 52 };

    expect(await matchAfter([nine, { ...redFive, armed: true }])).toBe("5p");
    expect(await matchAfter([nine, redFive])).toBeUndefined();
});

it("marks the board with the kind of the wait tile a mouse is over, until it leaves the tile", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((media) =>
        Object.assign(new EventTarget(), {
            addListener: vi.fn<() => void>(),
            matches: media === "(hover: hover)",
            media,
            onchange: null,
            removeListener: vi.fn<() => void>(),
        }),
    );
    const host = document.createElement("div");
    render(
        html`<div class="game-board" ${markPointedKinds()}>
            <div class="board-waits__tile" data-tile-kind="3s"><b></b></div>
            <i></i>
        </div>`,
        host,
    );
    const board = host.querySelector<HTMLElement>(".game-board");
    function matchOver(selector: string): string | undefined {
        host.querySelector(selector)?.dispatchEvent(new Event("pointerover", { bubbles: true }));
        return board?.dataset.match;
    }

    expect(matchOver("b")).toBe("3s");
    expect(matchOver("i")).toBeUndefined();
});
