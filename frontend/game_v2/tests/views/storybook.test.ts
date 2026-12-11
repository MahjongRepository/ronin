import { CHARACTER_IDS, characterName, characterStickers } from "@ronin/shared/characters";
import { type TemplateResult, render } from "lit-html";
import { describe, expect, test } from "vitest";

import { loadSeatScenario, receivedPayload } from "#tests/fixtures/seat-transcripts";
import { characterStickerFaces } from "@/entities/table";
import { CLIENT_MESSAGE_TYPE, GAME_ACTION, WIRE_KEY, buildRiichiAction } from "@/shared/protocol";
import { mountStorybookBoard } from "@/views/storybook-board";
import { mountStorybookDecisions } from "@/views/storybook-decisions";
import { storybookDiscardsView } from "@/views/storybook-discards";
import { storybookHandView } from "@/views/storybook-hand";
import { storybookMeldsView } from "@/views/storybook-melds";
import { storybookNav } from "@/views/storybook-nav";
import { storybookStickersView } from "@/views/storybook-stickers";

function renderTo(template: TemplateResult): HTMLElement {
    const el = document.createElement("div");
    render(template, el);
    return el;
}

describe("storybookNav", () => {
    test("renders badge links for all storybook pages", () => {
        const el = renderTo(storybookNav("/play/storybook"));
        const badges = el.querySelectorAll(".storybook-badge");
        expect([...badges].map((badge) => badge.textContent)).toEqual([
            "Tiles",
            "Board",
            "Decisions",
            "Discards",
            "Hand",
            "Melds",
            "Rotate",
            "Sounds",
            "Stickers",
            "System",
        ]);
    });

    test("marks the current page badge as active", () => {
        const el = renderTo(storybookNav("/play/storybook/melds"));
        const active = el.querySelector(".storybook-badge.active");
        expect(active).not.toBeNull();
        expect(active?.textContent).toBe("Melds");
    });
});

describe("storybookMeldsView", () => {
    test("renders a row for every meld story", () => {
        const el = renderTo(storybookMeldsView());
        const labels = [...el.querySelectorAll(".storybook-melds__label")].map(
            (label) => label.textContent,
        );
        expect(labels).toEqual([
            "Chi",
            "Pon",
            "Open Kan",
            "Closed Kan",
            "Closed Kan, aka 5",
            "Added Kan",
            "Added Kan, aka 5 called",
            "Added Kan, aka 5 from hand",
            "Added Kan, aka 5 added",
        ]);
        expect(el.querySelectorAll(".storybook-melds__row")).toHaveLength(9);
    });

    test("renders nav with melds badge active", () => {
        const el = renderTo(storybookMeldsView());
        const active = el.querySelector(".storybook-badge.active");
        expect(active?.textContent).toBe("Melds");
    });
});

describe("storybookDiscardsView", () => {
    test("renders all 7 discard sections", () => {
        const el = renderTo(storybookDiscardsView());
        const container = el.querySelector(".storybook");
        expect(container).not.toBeNull();
        const sections = container?.querySelectorAll("section");
        expect(sections).toHaveLength(7);
    });

    test("renders nav with discards badge active", () => {
        const el = renderTo(storybookDiscardsView());
        const active = el.querySelector(".storybook-badge.active");
        expect(active?.textContent).toBe("Discards");
    });
});

describe("storybookHandView", () => {
    test("renders all 4 hand sections", () => {
        const el = renderTo(storybookHandView());
        const container = el.querySelector(".storybook");
        expect(container).not.toBeNull();
        const sections = container?.querySelectorAll("section");
        expect(sections).toHaveLength(4);
    });

    test("renders nav with hand badge active", () => {
        const el = renderTo(storybookHandView());
        const active = el.querySelector(".storybook-badge.active");
        expect(active?.textContent).toBe("Hand");
    });

    test("renders a link to /play/storybook", () => {
        const el = renderTo(storybookHandView());
        const indexLink = el.querySelector('a[href="/play/storybook"]');
        expect(indexLink).not.toBeNull();
    });
});

describe("storybookStickersView", () => {
    test("shows every character's own set as cards with their ids and labels, and in its open picker", () => {
        const el = renderTo(storybookStickersView());
        const sections = [...el.querySelectorAll(".storybook section")].map((section) => ({
            cards: [...section.querySelectorAll(".storybook-sticker")].map((card) => [
                card.querySelector(".storybook-sticker__id")?.textContent,
                card.querySelector(".sticker-card")?.textContent,
                card.querySelector(".sticker-card")?.getAttribute("aria-label"),
            ]),
            name: section.querySelector("h2")?.textContent,
            picker: [...section.querySelectorAll(".sticker-picker__sticker")].map(
                (button) => button.textContent,
            ),
        }));

        expect(sections).toEqual(
            CHARACTER_IDS.map((character) => ({
                cards: characterStickerFaces(character).map(({ face, label, sticker }) => [
                    String(sticker),
                    face,
                    label,
                ]),
                name: characterName(character),
                picker: [...characterStickers(character)],
            })),
        );
    });
});

const CALL_PROMPT = loadSeatScenario("call_prompt_seat_1").transcript;

/** The board storybook mounted on the page's query `query`. */
function mountBoardStory(query: string): HTMLElement {
    history.replaceState(null, "", `/play/storybook/board${query}`);
    const host = document.createElement("div");
    mountStorybookBoard(host);
    return host;
}

describe("mountStorybookBoard", () => {
    test("opens the linked dora layout and switches back at the same board position, a seated player's cog and sticker button in the corner, and shows a sticker at every seat on its stickers story", () => {
        const host = mountBoardStory("?state=worst&dora=compass");
        expect(host.querySelector("[data-compass-dora]")).not.toBeNull();

        host.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.click();
        expect(location.search).toBe("?state=worst");
        expect(host.querySelector("[data-compass-dora]")).toBeNull();
        expect(host.querySelectorAll(".board-dora__tile")).toHaveLength(5);
        expect([
            host.querySelectorAll(".board-menu .game-menu__toggle").length,
            host.querySelectorAll(".board-sticker-picker .sticker-picker__toggle").length,
            host.querySelector(".board-sticker"),
        ]).toEqual([1, 1, null]);
        const stickers = mountBoardStory("?state=stickers");
        expect(
            [...stickers.querySelectorAll(".board-sticker")].map((card) =>
                [...card.classList].find((name) =>
                    /^board-sticker--(?:bottom|right|top|left)$/u.test(name),
                ),
            ),
        ).toEqual([
            "board-sticker--bottom",
            "board-sticker--right",
            "board-sticker--top",
            "board-sticker--left",
        ]);
    });
});

/** The decisions storybook mounted on the story `story` names. */
function mountStory(story: string): HTMLElement {
    history.replaceState(null, "", `/play/storybook/decisions?state=${story}`);
    const host = document.createElement("div");
    mountStorybookDecisions(host);
    return host;
}

describe("mountStorybookDecisions", () => {
    test("shows a transcript's checkpoint and, when its board is played, the answer the client describes", () => {
        const host = mountStory("riichi_pick");

        const pressed = host.querySelector('.decision-controls__action[aria-pressed="true"]');
        const tiles = host.querySelectorAll(".board-local button.hand-tile--declaring");
        tiles[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        const sent = host.querySelector(".decisions-storybook__sent")?.textContent ?? "";

        expect([
            pressed?.querySelector(".decision-controls__label")?.textContent?.trim(),
            tiles.length,
        ]).toEqual(["Riichi", 1]);
        expect(JSON.parse(sent)).toEqual({ message: buildRiichiAction(120, 3), type: "send" });
    });

    test("without a story shows every story owing a decision at once, each linking to its own board", () => {
        history.replaceState(null, "", "/play/storybook/decisions");
        const host = document.createElement("div");
        mountStorybookDecisions(host);
        const items = [...host.querySelectorAll(".decisions-gallery__item")];
        const links = items.map((item) => item.querySelector("a")?.getAttribute("href"));

        expect(links).toContain("?state=call_prompt");
        expect(links).not.toContain("?state=round_end");
        expect(items.every((item) => item.querySelector(".decision-controls") !== null)).toBe(true);
    });

    test("its Back link returns to the storybook index", () => {
        const back =
            mountStory("call_prompt").querySelector<HTMLAnchorElement>("a.board-storybook__btn");

        expect(back?.getAttribute("href")).toBe("/play/storybook");
    });

    test("builds every story the picker lists from its transcript's checkpoint", () => {
        const picker = mountStory("call_prompt");
        const stories = [...picker.querySelectorAll("option")].map((option) => option.value);

        expect(stories).not.toEqual([]);
        for (const story of stories) {
            expect(mountStory(story).querySelector(".game-board"), story).not.toBeNull();
        }
    });

    test("the page's settings cog says what ended the session: removed, replaced by another tab, or the game's end", () => {
        const labels = ["kicked", "replaced", "game_end"].map((story) =>
            mountStory(story).querySelector(".game-menu__toggle")?.getAttribute("aria-label"),
        );

        expect(labels).toEqual(["Settings, Removed", "Settings, Replaced", "Settings, Ended"]);
    });

    test("reopens the kuikae turn on the move_refused story's scripted refusal: its notice, and a discard sends again", () => {
        const host = mountStory("move_refused");
        const turnWaitId = Number(receivedPayload(CALL_PROMPT, "turn")[WIRE_KEY.WAIT_ID]);
        const [playable] = host.querySelectorAll<HTMLElement>(
            ".board-local .hand-tile--selectable",
        );
        playable.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        const sent = JSON.parse(
            host.querySelector(".decisions-storybook__sent")?.textContent ?? "",
        );

        expect(host.querySelector(".board-notice--warning")).not.toBeNull();
        expect(sent).toMatchObject({
            message: {
                [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
                [WIRE_KEY.WAIT_ID]: turnWaitId,
            },
        });
        expect(sent.message[WIRE_KEY.ACTION]).toBe(GAME_ACTION.DISCARD);
    });
});
