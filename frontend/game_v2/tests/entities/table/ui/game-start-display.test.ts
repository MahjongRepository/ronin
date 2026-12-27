import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { checkpointState } from "#tests/fixtures/seat-transcripts";
import {
    type LiveClient,
    NO_PLAY_UI,
    PlayBoard,
    playDisplay,
    stepGameClient,
} from "@/entities/client";

const PAGE_CLOCK = steadyClockOn(new ManualClock());

const DEALT = checkpointState("own_turn_seat_1", "dealt");

function renderBoard(state: LiveClient): HTMLElement {
    const host = document.createElement("div");
    render(
        PlayBoard({
            clock: PAGE_CLOCK,
            display: playDisplay(state, NO_PLAY_UI),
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
    return host;
}

interface SeatRow {
    readonly wind: string;
    readonly name: string;
    readonly marks: string;
}

function seatRows(host: HTMLElement): SeatRow[] {
    return [...host.querySelectorAll(".seating__seat")].map((row) => {
        function text(part: string): string {
            return row.querySelector(part)?.textContent?.replace(/\s+/gu, " ").trim() ?? "";
        }
        return {
            marks: text(".seating__marks"),
            name: text(".seating__name"),
            wind: text(".seating__wind"),
        };
    });
}

describe("GameStartDisplay", () => {
    it("seats the players from the dealer's seat round when the dealer is not seat 0", () => {
        const host = renderBoard({ ...DEALT, table: { ...DEALT.table, dealerSeat: 2 } });
        const names = DEALT.table.players.map((player) => player.name);

        const rows = seatRows(host);
        expect(rows).toMatchObject([
            { name: names[2], wind: "E" },
            { name: names[3], wind: "S" },
            { name: names[0], wind: "W" },
            { name: names[1], wind: "N" },
        ]);
        expect(rows[0].marks).toMatch(/^Dealer/u);
    });

    it("stays over the dealt board with each seat's score, its OK counting the start confirm down, then disabled while waiting for the others, gone by the first draw", () => {
        function countdown(now: number): string | undefined {
            return renderBoard({ ...DEALT, now }).querySelector(".seating__countdown")?.textContent;
        }
        const dealt = renderBoard(DEALT);
        const confirmed = stepGameClient(DEALT, {
            at: 1000,
            intent: { type: "confirm_opening" },
            kind: "intent",
        }).state;
        const waiting =
            renderBoard(confirmed).querySelector<HTMLButtonElement>(".seating__confirm");

        expect(DEALT.table.phase).toBe("in_round");
        expect(dealt.querySelectorAll(".seating__score")).toHaveLength(4);
        expect(dealt.querySelector(".seating__confirm-label")?.textContent).toBe("OK");
        expect(countdown(0)).toBe("10s left");
        expect(countdown(2500)).toBe("8s left");
        expect(waiting?.textContent?.replace(/\s+/gu, " ").trim()).toBe("Waiting… 9s left");
        expect(waiting?.disabled).toBe(true);
        expect(
            renderBoard(checkpointState("own_turn_seat_1", "first draw")).querySelector(".seating"),
        ).toBeNull();
    });
});
