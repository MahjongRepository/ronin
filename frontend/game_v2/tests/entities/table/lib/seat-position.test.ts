import { describe, expect, it } from "vitest";

import { seatAtPosition, seatPosition } from "@/entities/table/lib/seat-position";
import { SEAT_POSITIONS } from "@/entities/table/model/board-types";
import { SANMA } from "@/shared/game-mode";

const SEATS = [0, 1, 2];
const SIDES_FROM_WINDS_THE_VIEWER_STARTED_IN = [
    { next: "right", previous: "top", vacant: "left" },
    { next: "right", previous: "left", vacant: "top" },
    { next: "top", previous: "left", vacant: "right" },
] as const;

const TABLES = SEATS.flatMap((firstDealerSeat) =>
    SIDES_FROM_WINDS_THE_VIEWER_STARTED_IN.map((sides, windStartedIn) => ({
        ...sides,
        firstDealerSeat,
        viewer: (firstDealerSeat + windStartedIn) % SANMA.seatCount,
    })),
);

describe("seats at a table of three", () => {
    it.each(TABLES)(
        "leave the missing North's chair vacant at the $vacant, first dealer $firstDealerSeat seen from seat $viewer",
        ({ firstDealerSeat, next, previous, vacant, viewer }) => {
            const seating = { firstDealerSeat, mode: SANMA };
            const sides = SEATS.map((turns) =>
                seatPosition(seating, viewer, (viewer + turns) % SANMA.seatCount),
            );

            expect(sides).toEqual(["bottom", next, previous]);
            expect(sides.map((side) => seatAtPosition(seating, viewer, side))).toEqual(
                SEATS.map((turns) => (viewer + turns) % SANMA.seatCount),
            );
            expect(SEAT_POSITIONS.filter((side) => !sides.includes(side))).toEqual([vacant]);
            expect(() => seatAtPosition(seating, viewer, vacant)).toThrow(RangeError);
        },
    );
});
