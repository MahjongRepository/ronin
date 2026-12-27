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
            links: {
                achievements: "/achievements",
                confirm: "/games/g/continue",
                replay: "/play/history/g",
            },
            onBoardAppearance: () => {},
            onCommand: () => {},
            onLanguage: () => {},
            onWinds: () => {},
        }),
        host,
    );
}

function reachableByTab(control: HTMLButtonElement): boolean {
    return !control.disabled && control.tabIndex >= 0 && control.closest("[inert]") === null;
}

/** A live board in the document whose commands change its view's `ui` and redraw it, as the game view does. */
function mountLive(
    state: LiveClient,
    initial: PlayUi,
): {
    readonly host: HTMLElement;
    readonly commands: PlayCommand[];
} {
    const host = document.createElement("div");
    document.body.append(host);
    const commands: PlayCommand[] = [];
    let ui = initial;
    function draw(): void {
        render(
            PlayBoard({
                clock: PAGE_CLOCK,
                display: playDisplay(state, ui),
                links: {
                    achievements: "/achievements",
                    confirm: "/games/g/continue",
                    replay: "/play/history/g",
                },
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
    return { commands, host };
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
        expect(picked).toBe("true");
        expect(toggle?.getAttribute("aria-pressed")).toBe("false");
        expect(document.activeElement).toBe(toggle);
        host.remove();
    });

    it("keeps the focus on the hand's tile as a call offer opens, its controls reachable by Tab without moving it", () => {
        const host = document.createElement("div");
        document.body.append(host);
        drawPlay(host, checkpointState("call_prompt_seat_1", "seat 2 drew"));
        const tile = host.querySelector<HTMLButtonElement>(".board-local .hand-tile");
        tile?.focus();
        drawPlay(host, checkpointState("call_prompt_seat_1", "pon prompt"));
        const controls = [
            ...host.querySelectorAll<HTMLButtonElement>(
                ".board-actions .decision-controls__action",
            ),
        ];

        expect(tile).not.toBeNull();
        expect(document.activeElement).toBe(tile);
        expect(controls.map(reachableByTab)).toEqual(controls.map(() => true));
        expect(controls.length).toBeGreaterThan(0);
        host.remove();
    });
});
