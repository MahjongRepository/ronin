import { describe, expect, expectTypeOf, it } from "vitest";

import {
    BOARD_MOTION,
    type MotionTile,
    type TileMotion,
    drawTickWait,
    holdLeft,
    landingWait,
    motionCourse,
    motionLength,
    planTileMotion,
    releaseWait,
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
                duration: BOARD_MOTION.handReflow,
                kind: "reflow",
                source: "hand-3",
                target: "hand-3",
            },
            { kind: "flight", source: "hand-1", target: "meld-1" },
            { kind: "flight", source: "river-2", target: "meld-2" },
        ]);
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

    it("holds the viewer's and an opponent's concealed draw in step and observe mode, the viewer's own with a cue in live play alone, and nothing in a replay", () => {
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
            [heldDraw("own-drawn"), heldDraw("right-drawn")],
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
        expect([start!.travelled, end!.travelled, end!.offset]).toEqual([0, 1, 1]);
        expect((2 * cruise!.travelled) / cruise!.offset).toBeCloseTo(cruiseSpeed);
        expect((2 * (1 - brake!.travelled)) / (1 - brake!.offset)).toBeCloseTo(cruiseSpeed);
    });

    it("keeps a flight into a meld at one speed", () => {
        expect(
            motionCourse({ duration: BOARD_MOTION.flight, kind: "flight" }, "melds").map(
                ({ easing }) => easing,
            ),
        ).toEqual(["linear", "linear"]);
    });

    it.each(["return", "close"] as const)(
        "rests a %s at its start for the lead-in and releases it that much early, never before now",
        (kind) => {
            const motion = { delay: 20, duration: 120, kind };
            const [, moving] = motionCourse(motion, "hand");
            expect([
                moving?.travelled,
                moving?.offset,
                motionLength(motion),
                releaseWait(motion),
                releaseWait({ ...motion, delay: 400 }),
            ]).toEqual([
                0,
                BOARD_MOTION.leadIn / (120 + BOARD_MOTION.leadIn),
                120 + BOARD_MOTION.leadIn,
                0,
                400 - BOARD_MOTION.leadIn,
            ]);
        },
    );

    it("gives a rearranged hand no rest and its whole delay", () => {
        const motion = { delay: 300, duration: BOARD_MOTION.handReflow, kind: "reflow" } as const;
        expect([motionLength(motion), releaseWait(motion)]).toEqual([BOARD_MOTION.handReflow, 300]);
    });
});

describe("holdLeft", () => {
    it("counts down from the landing and is over once the hold has passed or nothing is landing", () => {
        expect([
            holdLeft(1000, 330, 1100),
            holdLeft(1000, 330, 1400),
            holdLeft(null, 330, 1100),
        ]).toEqual([230, 0, 0]);
    });
});

describe("landingWait and drawTickWait", () => {
    it("clicks at once on an answer after the landing and holds the draw tick from the landing, not the answer", () => {
        expect([
            landingWait(BOARD_MOTION.landing, 500),
            drawTickWait(BOARD_MOTION.landing, 500),
            landingWait(BOARD_MOTION.landing, 50),
            drawTickWait(BOARD_MOTION.landing, 50),
        ]).toEqual([0, 150, 150, 600]);
    });
});
