import { describe, expect, expectTypeOf, it } from "vitest";

import {
    BOARD_MOTION,
    type MotionTile,
    type TileMotion,
    drawTickWait,
    flightCourse,
    gatherLength,
    holdLeft,
    landingWait,
    motionCourse,
    motionLength,
    planTileMotion,
    releaseWait,
    resizeLeft,
} from "@/entities/table/lib/board-motion";

function tile(key: string, overrides: Partial<MotionTile> = {}): MotionTile {
    const rect = overrides.rect ?? { height: 40, left: 10, top: 100, width: 30 };
    return {
        concealed: false,
        drawn: false,
        id: key,
        index: 0,
        key,
        latest: false,
        painted: rect,
        rect,
        region: "hand",
        seat: "bottom",
        tsumogiri: false,
        ...overrides,
    };
}

function heldDraw(target: string): TileMotion {
    return { delay: 0, duration: 0, kind: "hold", source: null, target };
}

function openingHold(target: string): TileMotion {
    return { ...heldDraw(target), delay: BOARD_MOTION.dealHold };
}

function cued(hold: TileMotion): TileMotion {
    return { ...hold, duration: BOARD_MOTION.drawCue };
}

function rightBack(index: number, key = `slot-${index}`): MotionTile {
    return tile(key, {
        concealed: true,
        drawn: key === "drawn",
        id: "",
        index,
        rect: { height: 40, left: 10 + 30 * index, top: 10, width: 30 },
        seat: "right",
    });
}

function ownSlot(key: string, index: number, isDrawn = false): MotionTile {
    return tile(key, {
        drawn: isDrawn,
        index,
        rect: { height: 40, left: 30 * index + (isDrawn ? 15 : 0), top: 100, width: 30 },
    });
}

function ownDiscard(key: string): MotionTile {
    return tile(key, {
        rect: { height: 20, left: 40, top: 10, width: 15 },
        region: "discards",
    });
}

function crossingKeys(
    before: readonly MotionTile[],
    after: readonly MotionTile[],
): readonly string[] {
    return planTileMotion(before, after)
        .filter(({ crossesRow }) => crossesRow === true)
        .map(({ target }) => target);
}

describe("planTileMotion", () => {
    it("resizes a laid meld tile even when its corner stays fixed", () => {
        const hand = tile("hand");
        const meld = tile("meld", { region: "melds" });
        const resized = { ...meld, rect: { ...meld.rect, height: 32, width: 24 } };
        const result = planTileMotion([hand, meld], [hand, resized]);
        expect(result).toEqual([
            {
                delay: 0,
                duration: BOARD_MOTION.meldShift,
                kind: "reflow",
                source: meld.key,
                target: meld.key,
            },
        ]);
    });

    it.each(["step", "replay"] as const)(
        "follows a discard and closes the hand on the return's beat after its landing in %s mode",
        (mode) => {
            const first = tile("0");
            const second = tile("1", { rect: { ...first.rect, left: 40 } });
            const discarded = tile("river-1", {
                id: "1",
                rect: { ...first.rect, left: 60, top: 40 },
                region: "discards",
            });
            const moved = tile("0", { rect: { ...first.rect, left: 20 } });
            const result = planTileMotion([first, second], [moved, discarded], mode);
            expect(result).toEqual([
                {
                    delay: BOARD_MOTION.landing + BOARD_MOTION.returnHold,
                    duration: BOARD_MOTION.handClose,
                    kind: "close",
                    source: "0",
                    target: "0",
                },
                {
                    delay: 0,
                    duration: BOARD_MOTION.flight,
                    kind: "flight",
                    source: "1",
                    target: "river-1",
                },
            ]);
            expectTypeOf(result).toEqualTypeOf<readonly TileMotion[]>();
        },
    );

    it("assembles a meld from its caller's hand and another seat's river, sliding the rest of the hand without waiting for a landing", () => {
        const hand = tile("hand-1", { id: "1" });
        const kept = tile("hand-3", { id: "3", rect: { ...hand.rect, left: 40 } });
        const river = tile("river-2", {
            id: "2",
            region: "discards",
            seat: "left",
        });
        const meld = [hand, river].map((source) =>
            tile(`meld-${source.id}`, {
                id: source.id,
                rect: { ...source.rect, left: 200 },
                region: "melds",
            }),
        );
        const result = planTileMotion([hand, kept, river], [{ ...kept, rect: hand.rect }, ...meld]);
        expect(
            result.map(({ delay, duration, source, target, kind }) =>
                kind === "flight"
                    ? { kind, source, target }
                    : { delay, duration, kind, source, target },
            ),
        ).toEqual([
            {
                delay: 0,
                duration: BOARD_MOTION.callClose,
                kind: "close",
                source: "hand-3",
                target: "hand-3",
            },
            { kind: "flight", source: "hand-1", target: "meld-1" },
            { kind: "flight", source: "river-2", target: "meld-2" },
        ]);
    });

    it("keeps an opponent's called tiles in order from adjacent middle slots, landing together, while the hand slides shut over their gap", () => {
        const hand = Array.from({ length: 13 }, (_slot, index) =>
            tile(`slot-${index}`, {
                concealed: true,
                id: "",
                index,
                rect: { height: 40, left: 600 - 30 * index, top: 10, width: 30 },
                seat: "top",
            }),
        );
        const river = tile("river-9", { id: "9", region: "discards", seat: "right" });
        const melds = [1, 2, 9].map((id, index) =>
            tile(`meld-${id}`, {
                id: String(id),
                rect: { height: 32, left: 100 - 24 * index, top: 10, width: 24 },
                region: "melds",
                seat: "top",
            }),
        );
        const after = [...hand.slice(0, 11), ...melds];
        const plan = planTileMotion([...hand, river], after);
        const flights = plan.filter(({ kind }) => kind === "flight");
        expect(flights.map(({ source, target }) => [source, target])).toEqual([
            ["slot-5", "meld-1"],
            ["slot-6", "meld-2"],
            ["river-9", "meld-9"],
        ]);
        expect(flights[0]?.duration).toBe(flights[1]?.duration);
        const slides = plan.filter(({ kind }) => kind === "close");
        expect(slides.map(({ delay, source, target }) => [delay, source, target])).toEqual(
            [5, 6, 7, 8, 9, 10].map((slot) => [0, `slot-${slot + 2}`, `slot-${slot}`]),
        );
        const moved = after.map((slot) =>
            slot.region === "hand" ? { ...slot, rect: { ...slot.rect, top: 14 } } : slot,
        );
        expect(
            planTileMotion([...hand, river], moved).filter(({ kind }) => kind === "close"),
        ).toHaveLength(11);
        expect(gatherLength(plan, after)).toBeGreaterThanOrEqual(
            BOARD_MOTION.callClose + BOARD_MOTION.leadIn,
        );
    });

    it("holds a replacement drawn in the same frame as an opponent's kan, whose old drawn tile joins the hand", () => {
        const hand = [0, 1, 2, 3].map((index) => rightBack(index));
        const drawnTile = rightBack(5, "drawn");
        const added = tile("added", { id: "7", region: "melds", seat: "right" });
        const plan = planTileMotion([...hand, drawnTile], [...hand, drawnTile, added]);
        expect(plan.find(({ target }) => target === "drawn")).toEqual(heldDraw("drawn"));
        expect(plan.find(({ target }) => target === "slot-3")?.source).toBe("drawn");
    });

    it("carries the viewer's drawn tile across the row only when it sorts in before another tile", () => {
        const before = [ownSlot("a", 0), ownSlot("b", 1), ownSlot("c", 2), ownSlot("new", 3, true)];

        expect(
            crossingKeys(before, [
                ownSlot("a", 0),
                ownSlot("new", 1),
                ownSlot("c", 2),
                ownDiscard("b"),
            ]),
        ).toEqual(["new"]);
        expect(
            crossingKeys(before, [
                ownSlot("a", 0),
                ownSlot("b", 1),
                ownSlot("new", 2),
                ownDiscard("c"),
            ]),
        ).toEqual([]);
    });

    it("opens a hole in the middle of an opponent's concealed hand for a tedashi and closes it after the landing, but not for a tsumogiri", () => {
        const hand = [0, 1, 2, 3].map((index) =>
            tile(`slot-${index}`, {
                concealed: true,
                id: "",
                index,
                rect: { height: 40, left: 10 + 30 * index, top: 100, width: 30 },
                seat: "right",
            }),
        );
        const drawn = tile("drawn", {
            concealed: true,
            drawn: true,
            id: "",
            rect: { height: 40, left: 140, top: 100, width: 30 },
            seat: "right",
        });
        const tedashi = tile("river", {
            id: "4",
            region: "discards",
            seat: "right",
        });
        const flight = {
            delay: 0,
            duration: BOARD_MOTION.flight,
            kind: "flight",
            target: "river",
        };
        const shift = {
            delay: BOARD_MOTION.landing + BOARD_MOTION.holeHold,
            duration: BOARD_MOTION.handClose,
            kind: "close",
        };
        expect(planTileMotion([...hand, drawn], [...hand, tedashi])).toEqual([
            { ...shift, source: "slot-2", target: "slot-1" },
            { ...shift, source: "slot-3", target: "slot-2" },
            { ...shift, source: "drawn", target: "slot-3" },
            { ...flight, source: "slot-1" },
        ]);
        expect(
            planTileMotion([...hand, drawn], [...hand, { ...tedashi, tsumogiri: true }]),
        ).toEqual([{ ...flight, source: "drawn" }]);
    });

    it("holds the viewer's and an opponent's concealed draw in step and observe mode, the viewer's own with a cue in both, and nothing in a replay", () => {
        const own = tile("own");
        const ownDrawn = tile("own-drawn", { drawn: true, id: "9" });
        const opponent = tile("right-slot", {
            concealed: true,
            id: "",
            seat: "right",
        });
        const opponentDrawn = tile("right-drawn", {
            concealed: true,
            drawn: true,
            id: "",
            seat: "right",
        });
        const river = tile("river", { region: "discards", seat: "left" });
        const before = [own, opponent, river];
        const after = [own, ownDrawn, opponent, opponentDrawn, river];
        expect(
            (["step", "observe", "replay"] as const).map((mode) =>
                planTileMotion(before, after, mode),
            ),
        ).toEqual([
            [cued(heldDraw("own-drawn")), heldDraw("right-drawn")],
            [cued(heldDraw("own-drawn")), heldDraw("right-drawn")],
            [],
        ]);
    });

    it("holds an opponent's face-up draw only while observing", () => {
        const before = [
            tile("own"),
            tile("right-face", { id: "5", seat: "right" }),
            tile("river", { region: "discards", seat: "left" }),
        ];
        const after = [
            ...before,
            tile("right-face-drawn", { drawn: true, id: "6", seat: "right" }),
        ];
        expect(
            (["observe", "step", "replay"] as const).map((mode) =>
                planTileMotion(before, after, mode),
            ),
        ).toEqual([[heldDraw("right-face-drawn")], [], []]);
    });

    it("holds the round's opening draw for any seat by the draw hold, with or after its deal, but not in a replay", () => {
        const own = tile("own");
        const opponent = tile("right-slot", {
            concealed: true,
            id: "",
            seat: "right",
        });
        const dealerDrawn = tile("own-drawn", { drawn: true, id: "9" });
        const opponentDrawn = tile("right-drawn", {
            concealed: true,
            drawn: true,
            id: "",
            seat: "right",
        });
        expect(planTileMotion([], [own, dealerDrawn, opponent], "step")).toEqual([
            cued(openingHold("own-drawn")),
        ]);
        expect(planTileMotion([own, opponent], [own, opponent, opponentDrawn], "observe")).toEqual([
            openingHold("right-drawn"),
        ]);
        expect(planTileMotion([], [own, dealerDrawn, opponent], "replay")).toEqual([]);
    });

    it("flies an opponent's North out of the middle of its hand, which slides shut at once, and holds a replacement drawn in the same frame", () => {
        const slots = [0, 1, 2, 3].map((index) =>
            tile(`slot-${index}`, {
                concealed: true,
                id: "",
                index,
                rect: { height: 40, left: 200 - 30 * index, top: 10, width: 30 },
                seat: "top",
            }),
        );
        const drawn = tile("slot-drawn", { concealed: true, drawn: true, id: "", seat: "top" });
        const north = tile("top-norths-120", {
            id: "120",
            rect: { height: 20, left: 400, top: 60, width: 15 },
            region: "norths",
            seat: "top",
        });
        const slides = [
            { delay: 0, kind: "close", source: "slot-2", target: "slot-1" },
            { delay: 0, kind: "close", source: "slot-3", target: "slot-2" },
            { delay: 0, kind: "close", source: "slot-drawn", target: "slot-3" },
        ];
        const flight = { kind: "flight", source: "slot-1", target: north.key };

        const before = [...slots, drawn];
        expect(planTileMotion(before, [...slots, north])).toMatchObject([...slides, flight]);
        expect(planTileMotion(before, [...slots, drawn, north])).toMatchObject([
            ...slides,
            heldDraw("slot-drawn"),
            flight,
        ]);
    });

    it("times the viewer's North by its distance up to the longest travel, and sorts a far drawn tile in over the longer slide", () => {
        const rect = { height: 40, left: 0, top: 700, width: 30 };
        const north = tile("own-120", { id: "120", rect: { ...rect, left: 360 } });
        const drawn = tile("own-9", { drawn: true, id: "9", rect: { ...rect, left: 400 } });
        const sorted = tile("own-9", { id: "9", rect });
        function laid(left: number): MotionTile {
            return tile("rack-120", {
                id: "120",
                rect: { height: 20, left, top: 700, width: 15 },
                region: "norths",
            });
        }

        const far = planTileMotion([north, drawn], [sorted, laid(1160)]);
        expect(far).toMatchObject([
            { delay: 0, duration: BOARD_MOTION.handClose, kind: "close" },
            { duration: BOARD_MOTION.maxTravel, kind: "flight" },
        ]);
        expect(gatherLength(far, [sorted, laid(1160)])).toBe(BOARD_MOTION.maxTravel);
        expect(planTileMotion([north], [laid(375)])).toMatchObject([
            { duration: BOARD_MOTION.minTravel, kind: "flight" },
        ]);
    });

    it("draws the replacement of a first-turn North as any draw, never with the deal's hold", () => {
        const hand = tile("own");
        const north = tile("norths", { region: "norths" });
        const drawn = tile("own-drawn", { drawn: true });

        expect(planTileMotion([hand, north], [hand, north, drawn])).toEqual([
            cued(heldDraw("own-drawn")),
        ]);
    });

    it("reveals unknown hand slots in order without turning another seat's hidden tiles face up", () => {
        const before = [0, 1].map((index) =>
            tile(`slot-${index}`, { concealed: true, id: "", index }),
        );
        const after = before.map((_source, index) =>
            tile(`face-${index}`, { concealed: false, id: String(index), index }),
        );
        const result = planTileMotion(before, after);
        expect(result.map(({ source, delay, kind }) => ({ delay, kind, source }))).toEqual([
            { delay: 0, kind: "reveal", source: "slot-0" },
            { delay: BOARD_MOTION.revealTile, kind: "reveal", source: "slot-1" },
        ]);
        expect(planTileMotion(before, before)).toEqual([]);
    });
});

describe("motionCourse", () => {
    it("carries a river flight from rest to its cruising speed and back to rest without a jump in speed", () => {
        const [start, cruise, brake, end] = motionCourse(
            { duration: BOARD_MOTION.flight, kind: "flight" },
            "discards",
        );
        const cruiseSpeed =
            (brake!.travelled - cruise!.travelled) / (brake!.offset - cruise!.offset);
        expect(start!.travelled).toBe(0);
        expect(end!.travelled).toBe(1);
        expect(end!.offset).toBe(1);
        expect((2 * cruise!.travelled) / cruise!.offset).toBeCloseTo(cruiseSpeed);
        expect((2 * (1 - brake!.travelled)) / (1 - brake!.offset)).toBeCloseTo(cruiseSpeed);
    });

    it.each(["return", "close"] as const)(
        "rests a %s at its start for the lead-in and releases it that much early, never before now",
        (kind) => {
            const motion = { delay: 20, duration: 120, kind };
            const [, moving] = motionCourse(motion, "hand");
            expect(moving?.travelled).toBe(0);
            expect(moving?.offset).toBe(BOARD_MOTION.leadIn / (120 + BOARD_MOTION.leadIn));
            expect(motionLength(motion)).toBe(120 + BOARD_MOTION.leadIn);
            expect(releaseWait(motion)).toBe(0);
            expect(releaseWait({ ...motion, delay: 400 })).toBe(400 - BOARD_MOTION.leadIn);
        },
    );
});

describe("flightCourse", () => {
    it.each(["discards", "melds"] as const)(
        "ends the resize of a flight to the %s partway, its speed unchanged there",
        (region) => {
            const course = flightCourse({ duration: 200, kind: "flight" }, region);
            const settled = course.findIndex(({ travelled }) => resizeLeft(travelled) === 0);
            const [before, at, after] = course.slice(settled - 1, settled + 2);
            const speed = (at!.travelled - before!.travelled) / (at!.offset - before!.offset);
            expect(at!.travelled).toBe(BOARD_MOTION.resizeWithin);
            expect((after!.travelled - at!.travelled) / (after!.offset - at!.offset)).toBeCloseTo(
                speed,
            );
        },
    );
});

describe("holdLeft", () => {
    it("counts down from the landing and is over once the hold has passed or nothing is landing", () => {
        expect(holdLeft(1000, 330, 1100)).toBe(230);
        expect(holdLeft(1000, 330, 1400)).toBe(0);
        expect(holdLeft(null, 330, 1100)).toBe(0);
    });
});

describe("landingWait and drawTickWait", () => {
    it("clicks at once on an answer after the landing and holds the draw tick from the landing, not the answer", () => {
        expect(landingWait(BOARD_MOTION.landing, 500)).toBe(0);
        expect(drawTickWait(BOARD_MOTION.landing, 500)).toBe(150);
        expect(landingWait(BOARD_MOTION.landing, 50)).toBe(150);
        expect(drawTickWait(BOARD_MOTION.landing, 50)).toBe(600);
    });
});
