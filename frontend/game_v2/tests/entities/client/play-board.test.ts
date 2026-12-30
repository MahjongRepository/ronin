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
    stepGameClient,
    stepPlayUi,
} from "@/entities/client";
import { t } from "@/shared/i18n";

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

function asTestPlay(state: LiveClient): LiveClient {
    return {
        ...state,
        table: { ...state.table, options: { hints: true, ranked: null, testPlay: true } },
    };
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

    it("offers no replay at a test game's end and says before leaving one that it ends", () => {
        const host = document.createElement("div");
        const gameEnd = checkpointState("final_round_seat_1", "game end");
        const ended = stepGameClient(gameEnd, {
            at: gameEnd.now,
            intent: { type: "confirm_result" },
            kind: "intent",
        }).state;
        const playing = asTestPlay(checkpointState("own_turn_seat_1", "rinshan"));

        drawPlay(host, ended);
        expect(host.querySelector('a[href="/play/history/g"]')).not.toBeNull();
        drawPlay(host, asTestPlay(ended));
        expect(host.querySelector('a[href="/play/history/g"]')).toBeNull();
        expect(host.querySelector('a[href="/games/g/continue"]')).not.toBeNull();

        drawPlay(host, playing, stepPlayUi(playing, NO_PLAY_UI, { kind: "ask_leave" }));
        expect(host.querySelector(".leave-confirm__detail")?.textContent).toBe(
            t("game.leave.test_play_detail"),
        );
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
