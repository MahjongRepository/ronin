import { type PlayCommand, type PlaySwitches } from "@/entities/client";
import { type BoardDisplayState, type TableState } from "@/entities/table";
import { FOUR_PLAYER, type GameMode } from "@/shared/game-mode";

import { type StoryCall, type StoryRiichiSticks } from "./storybook-board-cues";
import { type StoryOffers } from "./storybook-board-offers";
import {
    SANMA_STORIES,
    SANMA_STORY_LABELS,
    SANMA_TABLES,
    type SanmaStory,
    sanmaBoard,
} from "./storybook-board-sanma";
import {
    BOARD_STATES,
    BOARD_STORIES,
    BOARD_STORY_LABELS,
    type BoardStory,
    DEFAULT_STORY,
} from "./storybook-board-states";
import { type StoryStickers } from "./storybook-board-stickers";
import { RESULT_STORIES, type ResultStory } from "./storybook-results";

export type TableStory = BoardStory | SanmaStory;

export const TABLE_STORIES: readonly TableStory[] = [...BOARD_STORIES, ...SANMA_STORIES];
export const TABLE_STORY_LABELS: Readonly<Record<TableStory, string>> = {
    ...BOARD_STORY_LABELS,
    ...SANMA_STORY_LABELS,
};

const FOUR_SEATED = { firstDealerSeat: 0, mode: FOUR_PLAYER };

export type StorySeating = Pick<TableState, "firstDealerSeat" | "mode">;

export function isSanmaStory(story: TableStory): story is SanmaStory {
    return story in SANMA_TABLES;
}

export function storyBoard(story: TableStory): BoardDisplayState {
    return isSanmaStory(story) ? sanmaBoard(story) : BOARD_STATES[story];
}

export function storySeating(story: TableStory): StorySeating {
    return isSanmaStory(story) ? SANMA_TABLES[story] : FOUR_SEATED;
}

export function storyMode(story: TableStory): GameMode {
    return storySeating(story).mode;
}

export type OverlayMode = "none" | "round_end" | "game_end";

const OVERLAY_MODES: readonly OverlayMode[] = ["none", "round_end", "game_end"];

export interface BoardStoryState {
    readonly compassDora: boolean;
    /** Set-aside Norths lie by their owner's plate, kept in the page's `?kita=plate`. */
    readonly kitaByPlate: boolean;
    readonly debug: boolean;
    /** The long notice shows in the notices' place, kept in the page's `?notice=long`. */
    readonly notice: boolean;
    /** The long notice is opened whole in its sheet. */
    readonly noticeOpen: boolean;
    /** The calls shown, held still, kept in the page's `?callout=`; null for none. */
    readonly callout: StoryCall | null;
    readonly overlay: OverlayMode;
    /** The game ends with two seats sharing first place, kept in the page's `?end=tied`. */
    readonly endTied: boolean;
    readonly unlocked: number;
    readonly story: TableStory;
    readonly result: ResultStory;
    /** The result shows the most indicators a hand can, kept in the page's `?indicators=max`. */
    readonly maxIndicators: boolean;
    readonly page: number;
    /** The seat the result's seats are placed around, kept in the page's `?viewer=`. */
    readonly viewerSeat: number;
    /** The result's mock OK was pressed, so it shows the seat waiting for the others. */
    readonly resultConfirmed: boolean;
    /** The result opens held, as a live round's end does, so its first showing stages (`held=1`). */
    readonly resultHeld: boolean;
    /**
     * The controls over the board, kept in the page's `?offers=`: the most one discard can offer, or a turn's pressed
     * riichi toggle (the widest control the band takes beside the timer); none by default.
     */
    readonly offers: StoryOffers;
    /** The viewer's sticker button: its picker, the card it sent and its cooldown. */
    readonly stickers: StoryStickers;
    /** The play switches as the reader turned them, and whether their names show. */
    readonly switches: PlaySwitches;
    readonly switchNames: boolean;
    /** The riichi stick check, on: how many seats, bottom first, have laid their stick, and the board's motion cue. */
    readonly sticks: StoryRiichiSticks | null;
}

export const DEFAULT_RESULT: ResultStory = "tsumo";

export function parseResultParam(param: string | null): ResultStory {
    return RESULT_STORIES.find((result) => result === param) ?? DEFAULT_RESULT;
}

export function parsePageParam(param: string | null): number {
    const page = Number(param ?? "0");
    return Number.isInteger(page) && page >= 0 ? page : 0;
}

export function parseOverlayParam(param: string | null): OverlayMode {
    return OVERLAY_MODES.find((mode) => mode === param) ?? "none";
}

export function parseStoryParam(param: string | null): TableStory {
    return TABLE_STORIES.find((story) => story === param) ?? DEFAULT_STORY;
}

export function syncQueryParam(name: string, value: string, fallback: string): void {
    const url = new URL(window.location.href);
    if (value === fallback) {
        url.searchParams.delete(name);
    } else {
        url.searchParams.set(name, value);
    }
    history.replaceState(null, "", url);
}

export interface BoardStoryHandlers {
    readonly showStory: (story: string) => void;
    readonly showResult: (result: string) => void;
    readonly showPage: (page: number) => void;
    readonly confirmResult: () => void;
    readonly showViewer: (seat: string) => void;
    readonly showCallout: (call: string) => void;
    readonly showOffers: (offers: string) => void;
    readonly toggleCompassDora: () => void;
    readonly toggleKitaByPlate: () => void;
    readonly toggleDebug: () => void;
    readonly toggleRiichiSticks: () => void;
    readonly layRiichiStick: () => void;
    readonly showUnlocked: (count: number) => void;
    readonly toggleOverlay: (mode: OverlayMode) => void;
    readonly openNotice: (open: boolean) => void;
    readonly toggleStickers: () => void;
    readonly closeStickers: () => void;
    readonly sendSticker: (sticker: number) => void;
    readonly toggleStickerMute: (seat: number) => void;
    readonly toggleStickerMenu: (seat: number | null) => void;
    readonly playSwitchCommand: (command: PlayCommand) => void;
}

export function parseViewerParam(value: string | null): number {
    const seat = Number(value ?? "0");
    return Number.isInteger(seat) && seat >= 0 && seat < 4 ? seat : 0;
}
