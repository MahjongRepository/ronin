import { type MountedView } from "@ronin/shared/router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { settled } from "@/__tests__/test-helpers";
import { mountTournamentsView } from "@/tournaments";
import { createTournament } from "@/tournaments/handlers";
import { readStartInput, startInputValue } from "@/tournaments/start";
import {
    createTournamentsState,
    groupTournaments,
    parseTournamentLists,
} from "@/tournaments/state";

let mounted: MountedView | null = null;

function listedTournament(id: string): Record<string, unknown> {
    return {
        created_at: 1_700_000_000,
        finished: 0,
        finished_at: null,
        id,
        name: `Cup ${id}`,
        playing: 0,
        starts_at: null,
    };
}

afterEach(() => {
    mounted?.unmount();
    mounted = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("the tournaments list", () => {
    it("still shows every other tournament when one row is malformed", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.stubGlobal(
            "fetch",
            vi.fn(async () =>
                Response.json({
                    can_create: true,
                    name_max_length: 50,
                    others: [listedTournament("b"), listedTournament("c")],
                    own: [{ ...listedTournament("broken"), playing: "two" }, listedTournament("a")],
                }),
            ),
        );
        const host = document.createElement("main");

        mounted = mountTournamentsView(host, { navigate: vi.fn() });
        await settled();

        expect(
            [...host.querySelectorAll(".lobby-tournament-list a")].map((link) =>
                link.getAttribute("href"),
            ),
        ).toEqual(["/tournaments/a", "/tournaments/b", "/tournaments/c"]);
    });
});

describe("groupTournaments", () => {
    it("sets the upcoming ones apart, the soonest first, until they start or finish", () => {
        const now = Date.now() / 1000;
        const lists = parseTournamentLists({
            can_create: true,
            name_max_length: 50,
            others: [
                { ...listedTournament("soon"), starts_at: now + 60 },
                { ...listedTournament("begun"), starts_at: now - 60 },
                listedTournament("undated"),
            ],
            own: [
                { ...listedTournament("later"), starts_at: now + 3600 },
                { ...listedTournament("called-off"), finished_at: now, starts_at: now + 60 },
            ],
        });
        const groups = lists === null ? null : groupTournaments(lists);

        expect(groups?.upcoming.map(({ id }) => id)).toEqual(["soon", "later"]);
        expect(groups?.started.map(({ id }) => id)).toEqual(["called-off", "begun", "undated"]);
    });
});

describe("the start time input", () => {
    it("gives back every value typed on the way to a year, so a redraw never overwrites it", () => {
        const typed = [
            "0002-03-04T05:06",
            "0020-03-04T05:06",
            "0202-03-04T05:06",
            "2027-12-31T23:59",
        ];

        expect(typed.map((value) => startInputValue(readStartInput(value)))).toEqual(typed);
        expect(startInputValue(readStartInput(""))).toBe("");
    });
});

describe("createTournament", () => {
    it("creates one tournament when submitted twice", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => Response.json({ tournament_id: "new" }, { status: 201 })),
        );
        const navigate = vi.fn();
        const state = createTournamentsState();
        const context = { isDisposed: () => false, navigate, render: () => {} };

        await Promise.all([
            createTournament(state, context, { name: "Spring Cup", startsAt: 1_900_000_000 }),
            createTournament(state, context, { name: "Spring Cup", startsAt: 1_900_000_000 }),
        ]);

        expect(fetch).toHaveBeenCalledExactlyOnceWith(
            "/api/lobby/tournaments",
            expect.objectContaining({
                body: JSON.stringify({ name: "Spring Cup", starts_at: 1_900_000_000 }),
            }),
        );
        expect(navigate).toHaveBeenCalledExactlyOnceWith("/tournaments/new");
    });
});
