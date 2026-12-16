import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { checkpointState } from "#tests/fixtures/seat-transcripts";
import {
    type LiveClient,
    NO_PLAY_UI,
    PlayBoard,
    type PlayCommand,
    type PlayUi,
    playDisplay,
    stepPlayUi,
} from "@/entities/client";

const PAGE_CLOCK = steadyClockOn(new ManualClock());

function drawPlay(host: HTMLElement, state: LiveClient, ui: PlayUi = NO_PLAY_UI): void {
    render(
        PlayBoard({
            clock: PAGE_CLOCK,
            display: playDisplay(state, ui),
            onBoardAppearance: () => {},
            onCommand: () => {},
            onLanguage: () => {},
            onWinds: () => {},
        }),
        host,
    );
}

/** Focus the hand's first tile on a board in the document at `before`, redraw it at `after`: what holds the focus then. */
function focusThrough(
    before: LiveClient,
    after: LiveClient,
): {
    readonly tile: HTMLButtonElement | null;
    readonly focused: Element | null;
    readonly controls: HTMLButtonElement[];
} {
    const host = document.createElement("div");
    document.body.append(host);
    drawPlay(host, before);
    const tile = host.querySelector<HTMLButtonElement>(".board-local .hand-tile");
    tile?.focus();
    drawPlay(host, after);
    const focused = document.activeElement;
    const controls = [
        ...host.querySelectorAll<HTMLButtonElement>(".board-actions .decision-controls__action"),
    ];
    host.remove();
    return { controls, focused, tile };
}

function reachableByTab(control: HTMLButtonElement): boolean {
    return !control.disabled && control.tabIndex >= 0 && control.closest("[inert]") === null;
}

/** Press the button `selector` names, and the class of the element focused once the render settles. */
async function pressFocused(host: HTMLElement, selector: string): Promise<string | undefined> {
    host.querySelector<HTMLButtonElement>(selector)?.click();
    await Promise.resolve();
    return document.activeElement?.className;
}

/** A live board in the document whose commands change its view's `ui` and redraw it, as the game view does. */
function mountLive(
    state: LiveClient,
    initial: PlayUi,
): {
    readonly host: HTMLElement;
    readonly commands: PlayCommand[];
    readonly show: (next: PlayUi) => void;
} {
    const host = document.createElement("div");
    document.body.append(host);
    const commands: PlayCommand[] = [];
    let ui = initial;
    function show(next: PlayUi): void {
        ui = next;
        draw();
    }
    function draw(): void {
        render(
            PlayBoard({
                clock: PAGE_CLOCK,
                display: playDisplay(state, ui),
                onBoardAppearance: () => {},
                onCommand: (command) => {
                    commands.push(command);
                    ui = stepPlayUi(state, ui, command);
                    draw();
                },
                onLanguage: () => {},
                onWinds: () => {},
            }),
            host,
        );
    }
    draw();
    return { commands, host, show };
}

/** Let every render's queued focus settle, as the page would before the player's next key. */
function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

describe("PlayBoard", () => {
    it("steps back from riichi's pick of a discard on Escape, the focus kept on the riichi toggle it turns off", () => {
        const { commands, host } = mountLive(
            checkpointState("own_turn_seat_1", "rinshan"),
            NO_PLAY_UI,
        );
        const toggle = host.querySelector<HTMLButtonElement>(
            ".decision-controls__action[aria-pressed]",
        );
        toggle?.click();
        const picked = toggle?.getAttribute("aria-pressed");
        toggle?.focus();
        toggle?.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
        );

        expect(commands).toEqual([{ kind: "toggle_riichi_pick" }, { kind: "step_back" }]);
        expect([
            picked,
            toggle?.getAttribute("aria-pressed"),
            document.activeElement === toggle,
        ]).toEqual(["true", "false", true]);
        host.remove();
    });

    it("gives the focus back to the hand, never the page's body, when the sheet closes as its last notice goes", async () => {
        const turn = checkpointState("call_prompt_seat_1", "turn");
        const failed: PlayUi = { ...NO_PLAY_UI, tileSprite: "failed" };
        const { host, show } = mountLive(turn, failed);
        const focusedOnOpen = await pressFocused(host, ".board-notice__more");
        show({ ...failed, noticeSheet: "tile_sprite", tileSprite: "ready" });
        await settled();

        expect(focusedOnOpen).toBe("notice-sheet__close");
        expect(host.querySelector(".notice-sheet")).toBeNull();
        expect(document.activeElement).toBe(host.querySelector(".board-local .hand-tile"));
        host.remove();
    });

    it("keeps the focus on the hand's tile as a call offer opens, its controls reachable by Tab without moving it", () => {
        const { controls, focused, tile } = focusThrough(
            checkpointState("call_prompt_seat_1", "seat 2 drew"),
            checkpointState("call_prompt_seat_1", "pon prompt"),
        );

        expect(tile).not.toBeNull();
        expect(focused).toBe(tile);
        expect(controls.map(reachableByTab)).toEqual(controls.map(() => true));
        expect(controls.length).toBeGreaterThan(0);
    });
});
