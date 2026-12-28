import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import { type NorthTile, type SeatPosition } from "@/entities/table/model/board-types";
import { Norths } from "@/entities/table/ui/norths";

const PILE: readonly NorthTile[] = [121, 120, 123].map((tileId) => ({ face: "4z", tileId }));

function pileTurns(seat: SeatPosition, norths: readonly NorthTile[]): string[] {
    const el = document.createElement("div");
    render(Norths(seat, norths, undefined), el);
    return Array.from(el.querySelectorAll<HTMLElement>(".tile"), (tile) =>
        tile.style.getPropertyValue("--uneven-turn"),
    );
}

describe("Norths", () => {
    it("a pile of set-aside Norths keeps one turn from every viewpoint and as it grows", () => {
        const [turn] = pileTurns("bottom", PILE.slice(0, 1));

        expect(turn).not.toBe("");
        for (const seat of ["bottom", "right", "top", "left"] as const) {
            expect(new Set(pileTurns(seat, PILE))).toEqual(new Set([turn]));
        }
    });
});
