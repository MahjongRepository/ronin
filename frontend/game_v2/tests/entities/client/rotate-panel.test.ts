import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import {
    type DecisionCountdown,
    type LeaveControls,
    RotatePanel,
    type RotatePanelView,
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

function renderPanel(view: RotatePanelView): HTMLElement {
    const host = document.createElement("div");
    render(
        RotatePanel(view, () => {}),
        host,
    );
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
});
