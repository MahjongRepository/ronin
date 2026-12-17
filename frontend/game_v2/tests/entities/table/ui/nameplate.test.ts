import { render } from "lit-html";
import { describe, expect, it, vi } from "vitest";

import { tableStateToDisplayState } from "@/entities/table/lib/board-mapper";
import {
    type BoardDisplayState,
    SEAT_POSITIONS,
    type SeatPosition,
} from "@/entities/table/model/board-types";
import {
    createInitialPlayerState,
    createInitialTableState,
} from "@/entities/table/model/initial-state";
import { type TableState } from "@/entities/table/model/types";
import { Nameplates } from "@/entities/table/ui/nameplate";
import { type StickerMutesProps } from "@/entities/table/ui/sticker-mutes";
import { SEAT_CONTROL_REASON } from "@/shared/protocol";

function nameplates(): BoardDisplayState["nameplates"] {
    const players = [
        createInitialPlayerState({ isAiPlayer: false, name: "Alice", score: 31_000, seat: 0 }),
        createInitialPlayerState({ isAiPlayer: true, name: "Bot", score: 25_000, seat: 1 }),
        createInitialPlayerState({ isAiPlayer: false, name: "Charlie", score: 18_000, seat: 2 }),
        {
            ...createInitialPlayerState({ isAiPlayer: false, name: "Dan", score: 26_000, seat: 3 }),
            aiStandIn: SEAT_CONTROL_REASON.LEFT,
            isRiichi: true,
        },
    ];
    const table: TableState = { ...createInitialTableState(), phase: "in_round", players };
    return tableStateToDisplayState(table, { bottomSeat: 0, reveal: "bottom" })!.nameplates;
}

function renderPlates(
    onView: ((seat: SeatPosition) => void) | null = null,
    stickerMutes?: StickerMutesProps,
): HTMLElement {
    const host = document.createElement("div");
    const plates = Nameplates(nameplates(), onView, stickerMutes);
    render(
        SEAT_POSITIONS.map((position) => plates[position]),
        host,
    );
    return host;
}

function plate(host: HTMLElement, position: SeatPosition): HTMLElement {
    const found = host.querySelector(`.nameplate--${position}`);
    if (!(found instanceof HTMLElement)) {
        throw new Error(`no ${position} nameplate`);
    }
    return found;
}

describe("Nameplates", () => {
    it("makes a live opponent's plate a button that opens its sticker control, marking hidden stickers on the plate", () => {
        const onToggleMenu = vi.fn();
        const host = renderPlates(null, {
            onToggle: vi.fn(),
            onToggleMenu,
            seats: [
                { muted: true, open: true, position: "right", seat: 1 },
                { muted: false, open: false, position: "top", seat: 2 },
            ],
        });
        const right = plate(host, "right");
        right.click();
        expect(right.tagName).toBe("BUTTON");
        expect(right.getAttribute("aria-expanded")).toBe("true");
        expect(right.querySelector(".nameplate__muted")).not.toBeNull();
        const top = plate(host, "top");
        expect(top.getAttribute("aria-expanded")).toBe("false");
        expect(top.querySelector(".nameplate__muted")).toBeNull();
        expect(plate(host, "bottom").tagName).toBe("DIV");
        expect(onToggleMenu).toHaveBeenCalledExactlyOnceWith(1);
    });
});
