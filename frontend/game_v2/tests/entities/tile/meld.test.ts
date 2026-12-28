import { type TemplateResult, render } from "lit-html";
import { describe, expect, test } from "vitest";

import { LYING_BODY, Meld, type MeldInput, meldTiles } from "@/entities/tile";
import { SANMA } from "@/shared/game-mode";

// Tile ID reference (136-format):
//   Man: 0-35 (type34 0-8), Pin: 36-71 (type34 9-17), Sou: 72-107 (type34 18-26)
//   Honor: 108-135 (type34 27-33)
//   Each type34 has 4 copies: tileId = type34 * 4 + copyIndex
//   Red fives: 16 (0m), 52 (0p), 88 (0s)

function renderTo(template: TemplateResult): HTMLElement {
    const el = document.createElement("div");
    render(template, el);
    return el;
}

function laidTiles(el: HTMLElement): NodeListOf<Element> {
    return el.querySelectorAll(".meld > .meld-tile");
}

/** The index of each laid tile carrying `cls`, left to right. */
function slotsWith(el: HTMLElement, cls: string): number[] {
    return [...laidTiles(el)].flatMap((tile, idx) => (tile.classList.contains(cls) ? [idx] : []));
}

function faces(el: HTMLElement): (string | null)[] {
    return [...laidTiles(el)].map((tile) => tile.querySelector("svg")!.getAttribute("aria-label"));
}

describe("Meld - chi", () => {
    test("called tile sideways at the left, the other two sorted after it", () => {
        const input: MeldInput = {
            calledTileId: 4,
            callerSeat: 0,
            fromSeat: 3,
            meldType: "chi",
            tileIds: [8, 4, 0],
        };
        const el = renderTo(Meld(meldTiles(input)));
        expect(slotsWith(el, "meld-tile-sideways")).toEqual([0]);
        expect(faces(el)).toEqual(["2-man", "1-man", "3-man"]);
    });
});

describe("Meld - pon (seat + 1 plays next: the caller's right, shimocha)", () => {
    test.each([
        { feeder: "kamicha", fromSeat: 3, slot: 0 },
        { feeder: "toimen", fromSeat: 2, slot: 1 },
        { feeder: "shimocha", fromSeat: 1, slot: 2 },
    ])("called from $feeder lies sideways at slot $slot", ({ fromSeat, slot }) => {
        const input: MeldInput = {
            calledTileId: 2,
            callerSeat: 0,
            fromSeat,
            meldType: "pon",
            tileIds: [0, 1, 2],
        };
        const el = renderTo(Meld(meldTiles(input)));
        expect(slotsWith(el, "meld-tile-sideways")).toEqual([slot]);
    });

    test("called from kamicha across seat 0 lies sideways at the left", () => {
        const input: MeldInput = {
            calledTileId: 38,
            callerSeat: 1,
            fromSeat: 0,
            meldType: "pon",
            tileIds: [36, 37, 38],
        };
        const el = renderTo(Meld(meldTiles(input)));
        expect(slotsWith(el, "meld-tile-sideways")).toEqual([0]);
    });
});

describe("Meld - closed kan", () => {
    test("lies as long as a pon: a face-down tile at each end, the other two stacked between them", () => {
        const input: MeldInput = {
            calledTileId: null,
            callerSeat: 0,
            fromSeat: null,
            meldType: "closed_kan",
            tileIds: [0, 1, 2, 3],
        };
        expect(meldTiles(input).map(({ kind }) => kind)).toEqual([
            "facedown",
            "stacked",
            "facedown",
        ]);
    });
});

describe("meldTiles at a table of three", () => {
    const [EAST, SOUTH, WEST] = [0, 1, 2];

    test.each([
        { callerSeat: EAST, fromSeat: SOUTH, slot: 2 },
        { callerSeat: EAST, fromSeat: WEST, slot: 1 },
        { callerSeat: SOUTH, fromSeat: WEST, slot: 2 },
        { callerSeat: SOUTH, fromSeat: EAST, slot: 0 },
        { callerSeat: WEST, fromSeat: EAST, slot: 1 },
        { callerSeat: WEST, fromSeat: SOUTH, slot: 0 },
    ])(
        "turns a tile toward the side its feeder sits at: seat $callerSeat from seat $fromSeat at slot $slot",
        ({ callerSeat, fromSeat, slot }) => {
            const laid = meldTiles(
                {
                    calledTileId: 2,
                    callerSeat,
                    fromSeat,
                    meldType: "pon",
                    tileIds: [0, 1, 2],
                },
                true,
                { firstDealerSeat: EAST, mode: SANMA },
            );
            expect(laid.findIndex(({ kind }) => kind === "sideways")).toBe(slot);
        },
    );
});

describe("meldTiles - closed kan with a red five", () => {
    test.each([
        { position: "first", tileIds: [16, 17, 18, 19] },
        { position: "last", tileIds: [17, 18, 19, 16] },
    ])("lays a red five given $position face up", ({ tileIds }) => {
        const input: MeldInput = {
            calledTileId: null,
            callerSeat: 0,
            fromSeat: null,
            meldType: "closed_kan",
            tileIds,
        };
        const laid = meldTiles(input).map((tile) =>
            tile.kind === "stacked" ? [tile.kind, tile.bottom, tile.top] : [tile.kind, tile.face],
        );
        expect(laid).toEqual([
            ["facedown", "5m"],
            ["stacked", "0m", "5m"],
            ["facedown", "5m"],
        ]);
    });
});

describe("meldTiles - added kan with a red five", () => {
    test.each([
        {
            addedTileId: 55,
            calledTileId: 52,
            laid: [
                ["stacked", "0p", "5p"],
                ["upright", "5p"],
                ["upright", "5p"],
            ],
            role: "called",
        },
        {
            addedTileId: 55,
            calledTileId: 54,
            laid: [
                ["stacked", "5p", "5p"],
                ["upright", "0p"],
                ["upright", "5p"],
            ],
            role: "from hand",
        },
        {
            addedTileId: 52,
            calledTileId: 54,
            laid: [
                ["stacked", "5p", "0p"],
                ["upright", "5p"],
                ["upright", "5p"],
            ],
            role: "added",
        },
    ])("keeps a red five $role in its place", ({ addedTileId, calledTileId, laid }) => {
        const input: MeldInput = {
            addedTileId,
            calledTileId,
            callerSeat: 0,
            fromSeat: 3,
            meldType: "added_kan",
            tileIds: [52, 53, 54, 55],
        };
        const laidFaces = meldTiles(input).map((tile) =>
            tile.kind === "stacked" ? [tile.kind, tile.bottom, tile.top] : [tile.kind, tile.face],
        );
        expect(laidFaces).toEqual(laid);
    });
});

describe("Meld - open and added kans", () => {
    const KANS: readonly ("open_kan" | "added_kan")[] = ["open_kan", "added_kan"];

    function kanFrom(meldType: "open_kan" | "added_kan", fromSeat: number): MeldInput {
        const kan = { calledTileId: 2, callerSeat: 0, fromSeat, tileIds: [0, 1, 2, 3] };
        return meldType === "added_kan"
            ? { ...kan, addedTileId: 3, meldType }
            : { ...kan, meldType };
    }

    test.each(
        KANS.flatMap((meldType) => [
            { feeder: "kamicha", fromSeat: 3, meldType, slot: 0 },
            { feeder: "toimen", fromSeat: 2, meldType, slot: 1 },
            { feeder: "shimocha", fromSeat: 1, meldType, slot: 2 },
        ]),
    )(
        "$meldType called from $feeder lies as long as a pon, stacked on its called tile at slot $slot",
        ({ fromSeat, meldType, slot }) => {
            const laid = meldTiles(kanFrom(meldType, fromSeat));
            expect(laid).toHaveLength(3);
            expect(laid[slot]).toMatchObject({ bottomId: 2, kind: "stacked", topId: 3 });
        },
    );

    test("tells an added kan from an open one at every seat: its fourth tile lies head to foot against the called one", () => {
        function facesAlike(meldType: "open_kan" | "added_kan", turn: 0 | 90 | 180 | 270): boolean {
            const laid = meldTiles(kanFrom(meldType, 3));
            const el = renderTo(Meld(laid, { turn }));
            const [first, second] = [
                ...el.querySelectorAll(".meld-tile-stacked .tile__face > g"),
            ].map((art) => art.getAttribute("transform"));
            return first === second;
        }
        const turns = [0, 90, 180, 270] as const;
        expect(turns.map((turn) => facesAlike("open_kan", turn))).toEqual([true, true, true, true]);
        expect(turns.map((turn) => facesAlike("added_kan", turn))).toEqual([
            false,
            false,
            false,
            false,
        ]);
    });

    test("paints an added kan's tile nearer the screen's bottom or right last at every seat, square-topped against one above it", () => {
        const input: MeldInput = {
            addedTileId: 3,
            calledTileId: 2,
            callerSeat: 0,
            fromSeat: 1,
            meldType: "added_kan",
            tileIds: [0, 1, 2, 3],
        };
        const parts = ([0, 90, 180, 270] as const).map((turn) => [
            ...renderTo(Meld(meldTiles(input), { turn })).querySelectorAll(
                ".meld-tile-stacked > *",
            ),
        ]);
        const paintOrder = parts.map((stack) =>
            stack.map((part) =>
                part.classList.contains("meld-tile-stacked-bottom") ? "called" : "added",
            ),
        );
        const joined = parts.map((stack) =>
            stack.map(
                (part) =>
                    part
                        .querySelector('.tile__body use[href^="#body-"]:not(.tile__apart)')
                        ?.getAttribute("href")
                        ?.endsWith("-joined") === true,
            ),
        );

        expect(paintOrder).toEqual([
            ["added", "called"],
            ["called", "added"],
            ["called", "added"],
            ["added", "called"],
        ]);
        expect(joined).toEqual([
            [false, true],
            [true, true],
            [false, true],
            [false, false],
        ]);
    });

    test("reserves an added kan's stack its oblique slot, foreshortened along the screen's y axis at every seat", () => {
        const input: MeldInput = {
            addedTileId: 3,
            calledTileId: 2,
            callerSeat: 0,
            fromSeat: 1,
            meldType: "added_kan",
            tileIds: [0, 1, 2, 3],
        };
        const slots = ([0, 90] as const).map((turn) => {
            const stacked = renderTo(Meld(meldTiles(input), { turn })).querySelector<HTMLElement>(
                ".meld-tile-stacked",
            );
            return ["--slot-across-share", "--slot-down-share"].map((name) =>
                Number(stacked?.style.getPropertyValue(name)),
            );
        });

        expect(slots).toEqual([
            [1, LYING_BODY.topShare],
            [LYING_BODY.topShare, 1],
        ]);
    });
});

describe("Meld uneven turns", () => {
    const pon: MeldInput = {
        calledTileId: 2,
        callerSeat: 0,
        fromSeat: 2,
        meldType: "pon",
        tileIds: [0, 1, 2],
    };

    function turnsById(input: MeldInput, onTable: boolean): Map<string | undefined, string> {
        const el = renderTo(Meld(meldTiles(input), { onTable }));
        return new Map(
            [...el.querySelectorAll<HTMLElement>("[data-tile-id]")].map((slot) => [
                slot.dataset.tileId,
                slot.querySelector<HTMLElement>(".tile")!.style.getPropertyValue("--uneven-turn"),
            ]),
        );
    }

    test("keeps a pon's tiles at their turns when the fourth tile makes it a kan", () => {
        const before = turnsById(pon, true);
        const after = turnsById(
            { ...pon, addedTileId: 3, meldType: "added_kan", tileIds: [0, 1, 2, 3] },
            true,
        );

        expect(before.size).toBe(3);
        for (const [tileId, turn] of before) {
            expect(turn).not.toBe("");
            expect(after.get(tileId)).toBe(turn);
        }
    });

    test("lies straight off the table, as in the result panel", () => {
        expect(new Set(turnsById(pon, false).values())).toEqual(new Set([""]));
    });
});
