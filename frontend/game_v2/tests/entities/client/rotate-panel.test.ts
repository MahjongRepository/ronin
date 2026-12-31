import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import { checkpointState } from "#tests/fixtures/seat-transcripts";
import {
    type DecisionCountdown,
    type LeaveControls,
    NO_PLAY_UI,
    type PlayCommand,
    RotatePanel,
    type RotatePanelView,
    playDisplay,
    stepGameClient,
} from "@/entities/client";
import { CONNECTION_STATUS } from "@/shared/protocol";

const LEAVE: LeaveControls = { command: { kind: "ask_leave" }, confirming: false };

function running(secondsLeft: number): DecisionCountdown {
    return { clock: null, kind: "running", move: "turn", secondsLeft };
}

function inBank(secondsLeft: number): DecisionCountdown {
    const clock = { bankSeconds: secondsLeft, baseSeconds: 0, inBank: true };
    return { clock, kind: "running", move: "turn", secondsLeft };
}

function renderPanel(
    view: RotatePanelView,
    onCommand: (command: PlayCommand) => void = () => {},
): HTMLElement {
    const host = document.createElement("div");
    render(RotatePanel(view, onCommand), host);
    return host;
}

describe("RotatePanel", () => {
    it("announces the countdown only when its turn enters the bank, crosses 10 and 5 seconds and expires", () => {
        const status = { label: "Connected", tone: CONNECTION_STATUS.CONNECTED, word: "" };
        const countdowns = [running(12), inBank(12), ...[10, 6, 5, 1].map(running), inBank(8)];
        const expired: DecisionCountdown = { kind: "expired", move: "turn" };

        const announced = [...countdowns, expired].map(
            (countdown) =>
                renderPanel({
                    failure: null,
                    gameRuns: true,
                    leave: LEAVE,
                    offersLandscape: false,
                    opening: null,
                    owedCountdown: countdown,
                    status,
                    testPlay: false,
                }).querySelector("[aria-live=polite]")?.textContent,
        );

        expect(announced).toEqual([
            "",
            "Your time bank is running",
            "10 seconds or less left",
            "10 seconds or less left",
            "5 seconds or less left",
            "5 seconds or less left",
            "10 seconds or less left",
            "Time is up",
        ]);
    });

    it("confirms the game's start where the browser cannot turn the page, then waits, and offers it neither with Tap to play nor once play began", () => {
        const dealt = checkpointState("own_turn_seat_1", "dealt");
        const intent = { type: "confirm_opening" } as const;
        const sent = stepGameClient(dealt, { at: 1000, intent, kind: "intent" }).state;
        const playing = checkpointState("own_turn_seat_1", "first draw");
        const commands: PlayCommand[] = [];
        function startButton(state: typeof dealt, canEnterLandscape = false): Element | null {
            const view = playDisplay(state, { ...NO_PLAY_UI, canEnterLandscape });
            return renderPanel(view, (command) => commands.push(command)).querySelector(
                ".rotate-panel__start",
            );
        }

        startButton(dealt)?.dispatchEvent(new MouseEvent("click"));

        expect(commands).toEqual([{ intent, kind: "intent" }]);
        expect(startButton(sent)?.matches(":disabled")).toBe(true);
        expect(startButton(dealt, true)).toBeNull();
        expect(startButton(playing)).toBeNull();
    });
});
