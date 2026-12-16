import { type PlayCommand, type PlaySwitches } from "@/entities/client";

import { type StoryCall, type StoryRiichiSticks } from "./storybook-board-cues";
import { type StoryOffers } from "./storybook-board-offers";
import { BOARD_STORIES, type BoardStory, DEFAULT_STORY } from "./storybook-board-states";
import { type StoryStickers } from "./storybook-board-stickers";
import { RESULT_STORIES, type ResultStory } from "./storybook-results";

export type OverlayMode = "none" | "round_end" | "game_end";

const OVERLAY_MODES: readonly OverlayMode[] = ["none", "round_end", "game_end"];

export interface BoardStoryState {
    readonly compassDora: boolean;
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
    readonly story: BoardStory;
    readonly result: ResultStory;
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

export function parseResultParam(search: string): ResultStory {
    const param = new URLSearchParams(search).get("result");
    return RESULT_STORIES.find((result) => result === param) ?? DEFAULT_RESULT;
}

export function parsePageParam(search: string): number {
    const page = Number(new URLSearchParams(search).get("page") ?? "0");
    return Number.isInteger(page) && page >= 0 ? page : 0;
}

export function parseOverlayParam(search: string): OverlayMode {
    const param = new URLSearchParams(search).get("overlay");
    return OVERLAY_MODES.find((mode) => mode === param) ?? "none";
}

export function parseStoryParam(search: string): BoardStory {
    const param = new URLSearchParams(search).get("state");
    return BOARD_STORIES.find((story) => story === param) ?? DEFAULT_STORY;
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
    readonly toggleDebug: () => void;
    readonly toggleRiichiSticks: () => void;
    readonly layRiichiStick: () => void;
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
