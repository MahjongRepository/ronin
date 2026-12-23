import { describe, expect, expectTypeOf, it } from "vitest";

import {
    WIRE_DRAW,
    WIRE_STICKER,
    wireDrawNotice,
    wireMeld,
    wireNuki,
    wireRonPrompt,
    wireRoundEnd,
    wireSeatDiscard,
    wireSessionError,
} from "#tests/fixtures/wire";
import {
    ARRIVAL_PACE_CLEARED,
    type ArrivalPace,
    type PaceStep,
    arriveAtPace,
    wakeArrivalPace,
} from "@/entities/client";
import { type ArrivalClass, SESSION_ERROR_CODE, arrivalClassOf } from "@/shared/protocol";

const DISCARD = arrivalClassOf(wireSeatDiscard(1, 40, {}));
const RON_PROMPT = arrivalClassOf(wireRonPrompt(0, 1, 40, 2));
const NOTICE = arrivalClassOf(wireDrawNotice(2));
const OWN_DRAW = arrivalClassOf(WIRE_DRAW);
const MELD = arrivalClassOf(wireMeld(16_530));
const NUKI = arrivalClassOf(wireNuki(2, 120));
const STICKER = arrivalClassOf(WIRE_STICKER);
const ROUND_END = arrivalClassOf(wireRoundEnd(3));
const SESSION_ERROR = arrivalClassOf(wireSessionError(SESSION_ERROR_CODE.RATE_LIMITED));

interface Pacer {
    readonly arrive: (
        label: string,
        arrival: ArrivalClass,
        at: number,
        decisionPending?: boolean,
    ) => PaceStep<string>;
    readonly wake: (at: number) => PaceStep<string>;
}

function pacer(): Pacer {
    let state: ArrivalPace<string> = ARRIVAL_PACE_CLEARED;
    return {
        arrive(label, arrival, at, decisionPending = false) {
            const step = arriveAtPace(
                state,
                { arrival, event: label, receivedAt: at },
                decisionPending,
            );
            expectTypeOf(step).toEqualTypeOf<PaceStep<string>>();
            state = step.state;
            return step;
        },
        wake(at) {
            const step = wakeArrivalPace(state, at);
            expectTypeOf(step).toEqualTypeOf<PaceStep<string>>();
            state = step.state;
            return step;
        },
    };
}

function releasesOf(steps: readonly PaceStep<string>[]): (readonly string[])[] {
    return steps.map((step) => step.release);
}

describe("arrival pacer", () => {
    it("releases moves at the server's normal spacing on arrival, with no wake", () => {
        const pace = pacer();
        const steps = [
            pace.arrive("d0", DISCARD, 0),
            pace.arrive("sticker", STICKER, 10),
            pace.arrive("n1", NOTICE, 150),
            pace.arrive("d1", DISCARD, 300),
            pace.arrive("pon", MELD, 450),
            pace.arrive("d3", DISCARD, 600),
            pace.arrive("draw", OWN_DRAW, 750),
        ];
        expect(releasesOf(steps)).toEqual([
            ["d0"],
            ["sticker"],
            ["n1"],
            ["d1"],
            ["pon"],
            ["d3"],
            ["draw"],
        ]);
        expect(steps.map((step) => step.wakeAt)).toEqual(steps.map(() => null));
    });

    it.each([
        ["kan", MELD],
        ["nuki", NUKI],
    ])(
        "plays a compressed go-around one beat move per 300 ms in order, a %s's replacement draw with it",
        (name, setAside) => {
            const pace = pacer();
            const arrivals = [
                pace.arrive("d0", DISCARD, 0),
                pace.arrive("n1", NOTICE, 10),
                pace.arrive("d1", DISCARD, 10),
                pace.arrive("sticker", STICKER, 10),
                pace.arrive("n2", NOTICE, 10),
                pace.arrive(name, setAside, 10),
                pace.arrive("rinshan", NOTICE, 10),
                pace.arrive("d2", DISCARD, 10),
                pace.arrive("draw", OWN_DRAW, 10),
            ];
            expect(releasesOf(arrivals)).toEqual([["d0"], ["n1"], [], [], [], [], [], [], []]);
            expect(arrivals.at(-1)?.wakeAt).toBe(300);

            const wakes = [pace.wake(300), pace.wake(600), pace.wake(900), pace.wake(1200)];
            expect(releasesOf(wakes)).toEqual([
                ["d1", "sticker", "n2"],
                [name, "rinshan"],
                ["d2"],
                ["draw"],
            ]);
            expect(wakes.map((step) => step.wakeAt)).toEqual([600, 900, 1200, null]);
        },
    );

    it("jumps past four queued beat moves and lets the rest of the burst through", () => {
        const pace = pacer();
        pace.arrive("d0", DISCARD, 0);
        const parked = [
            pace.arrive("n1", NOTICE, 10),
            pace.arrive("d1", DISCARD, 10),
            pace.arrive("n2", NOTICE, 10),
            pace.arrive("d2", DISCARD, 10),
            pace.arrive("pon", MELD, 10),
            pace.arrive("d3", DISCARD, 10),
            pace.arrive("n1b", NOTICE, 10),
        ];
        expect(parked.at(-1)?.release).toEqual([]);

        const jump = pace.arrive("d1b", DISCARD, 10);
        expect(jump.release).toEqual(["d1", "n2", "d2", "pon", "d3", "n1b", "d1b"]);
        expect(jump.wakeAt).toBeNull();

        const tail = [
            pace.arrive("n2b", NOTICE, 20),
            pace.arrive("d2b", DISCARD, 20),
            pace.arrive("n3b", NOTICE, 20),
            pace.arrive("d3b", DISCARD, 20),
            pace.arrive("draw", OWN_DRAW, 20),
        ];
        expect(releasesOf(tail)).toEqual([["n2b"], ["d2b"], ["n3b"], ["d3b"], ["draw"]]);
        expect(tail.at(-1)?.wakeAt).toBeNull();

        pace.arrive("rate limited", SESSION_ERROR, 30);
        pace.arrive("d0c", DISCARD, 30);
        const drawAfterError = pace.arrive("draw after error", OWN_DRAW, 30);
        expect(drawAfterError.release).toEqual(["draw after error"]);
        expect(drawAfterError.wakeAt).toBeNull();

        expect(pace.arrive("own discard", DISCARD, 1000, true).release).toEqual(["own discard"]);
        const paced = pace.arrive("pon", MELD, 1010);
        expect(paced.release).toEqual([]);
        expect(paced.wakeAt).toBe(1300);
    });

    it("releases the whole queue by its 1200 ms age budget when the first wake runs late", () => {
        const pace = pacer();
        pace.arrive("d0", DISCARD, 0);
        for (const [label, arrival] of [
            ["n1", NOTICE],
            ["d1", DISCARD],
            ["n2", NOTICE],
            ["d2", DISCARD],
            ["n3", NOTICE],
            ["d3", DISCARD],
            ["draw", OWN_DRAW],
        ] as const) {
            pace.arrive(label, arrival, 0);
        }

        const late = pace.wake(1150);
        expect(late.release).toEqual(["d1", "n2"]);
        expect(late.wakeAt).toBe(1200);
        expect(pace.wake(1200).release).toEqual(["d2", "n3", "d3", "draw"]);
    });

    it("flushes the queued moves ahead of a boundary, in order", () => {
        const pace = pacer();
        pace.arrive("d0", DISCARD, 0);
        expect(pace.arrive("pon", MELD, 10).release).toEqual([]);
        expect(pace.arrive("d2", DISCARD, 10).release).toEqual([]);

        const end = pace.arrive("ron", ROUND_END, 20);
        expect(end.release).toEqual(["pon", "d2", "ron"]);
        expect(end.wakeAt).toBeNull();
    });

    it("releases a move at once while the viewer's decision is pending", () => {
        const pace = pacer();
        pace.arrive("d0", DISCARD, 0);
        const resolved = pace.arrive("pon", MELD, 10, true);
        expect(resolved.release).toEqual(["pon"]);
        expect(resolved.wakeAt).toBeNull();
    });

    it("releases the queue through a move that follows a queued wait opening", () => {
        const pace = pacer();
        pace.arrive("d0", DISCARD, 0);
        pace.arrive("n1", NOTICE, 10);
        expect(pace.arrive("d1", DISCARD, 10).release).toEqual([]);
        expect(pace.arrive("ron prompt", RON_PROMPT, 10).release).toEqual([]);
        const resolved = pace.arrive("pon", MELD, 20);
        expect(resolved.release).toEqual(["d1", "ron prompt", "pon"]);
        expect(resolved.wakeAt).toBeNull();
    });
});
