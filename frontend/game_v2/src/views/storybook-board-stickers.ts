import { type CharacterId, characterName } from "@ronin/shared/characters";
import { type TemplateResult } from "lit-html";

import { STICKER_COOLDOWN_MS, StickerPicker } from "@/entities/client";
import {
    type BoardStickers,
    STICKER_MS,
    type SeatSticker,
    type StickerMutesProps,
    boardStickers,
    characterStickerFaces,
    seatPosition,
} from "@/entities/table";
import { type Clock } from "@/shared/clock";
import { type Seating } from "@/shared/game-mode";

import { type BoardStoryHandlers } from "./storybook-board-story";

/** The character the board storybook's viewer plays, whose set its sticker button offers. */
const VIEWER_CHARACTER: CharacterId = 1;

/** A sticker at every seat at once, the viewer's own included, from both characters' sets, the widest face among them. */
const HELD_STICKERS: readonly SeatSticker[] = [
    { at: 0, character: VIEWER_CHARACTER, lateMs: 0, seat: 0, sticker: 2 },
    { at: 0, character: 2, lateMs: 0, seat: 1, sticker: 6 },
    { at: 0, character: 1, lateMs: 0, seat: 2, sticker: 5 },
    { at: 0, character: 2, lateMs: 0, seat: 3, sticker: 4 },
];

/**
 * The viewer's sticker button as the storybook plays it: whether its picker is open, the sticker it last sent while
 * that card shows, and when its cooldown ends; null for none. `muted`: the opponents whose stickers the viewer hid;
 * `menu`: the opponent whose plate's sticker control is open.
 */
interface StoryStickers {
    readonly open: boolean;
    readonly menu: number | null;
    readonly sent: { readonly sticker: number; readonly at: number } | null;
    readonly readyAt: number | null;
    readonly muted: readonly number[];
}

const NO_STORY_STICKERS: StoryStickers = {
    menu: null,
    muted: [],
    open: false,
    readyAt: null,
    sent: null,
};

/** The opponents the viewer at the bottom (seat 0) faces, whose plates carry the sticker buttons. */
const OPPONENT_SEATS: readonly number[] = [1, 2, 3];

/**
 * The cards the board shows: the held sticker at every seat when the story asks for them, the viewer's sent one in
 * place of its own while it shows.
 */
function storyBoardStickers(
    held: boolean,
    { muted, sent }: StoryStickers,
    seating: Seating,
): BoardStickers {
    const own: readonly SeatSticker[] =
        sent === null
            ? []
            : [
                  {
                      at: sent.at,
                      character: VIEWER_CHARACTER,
                      lateMs: 0,
                      seat: 0,
                      sticker: sent.sticker,
                  },
              ];
    const kept = (held ? HELD_STICKERS : []).filter(
        (card) => (own.length === 0 || card.seat !== 0) && !muted.includes(card.seat),
    );
    return boardStickers([...kept, ...own], 0, seating);
}

interface StoryStickerHandlers {
    readonly toggle: () => void;
    readonly send: (sticker: number) => void;
}

/** The viewer's sticker button with the storybook's picker, cooldown and handlers. */
function storyStickerPicker(
    { open, readyAt }: StoryStickers,
    handlers: StoryStickerHandlers,
): TemplateResult {
    return StickerPicker({
        display: {
            character: characterName(VIEWER_CHARACTER),
            cooldownUntil: readyAt,
            open,
            ready: readyAt === null,
            stickers: characterStickerFaces(VIEWER_CHARACTER),
        },
        onSend: handlers.send,
        onToggleOpen: handlers.toggle,
    });
}

/**
 * The sticker button's state after a send at the clock's now: the picker closed, the card shown, the cooldown
 * started; `later` is handed the state that clears the card once its time is past, and the one that ends the cooldown.
 */
function sentStoryStickers(
    sticker: number,
    clock: Clock,
    later: (delayMs: number, settle: (current: StoryStickers) => StoryStickers) => void,
): Omit<StoryStickers, "muted" | "menu"> {
    const at = clock.now();
    const readyAt = at + STICKER_COOLDOWN_MS;
    later(STICKER_MS, (current) =>
        current.sent?.at === at ? { ...current, sent: null } : current,
    );
    later(STICKER_COOLDOWN_MS, (current) =>
        current.readyAt === readyAt ? { ...current, readyAt: null } : current,
    );
    return { open: false, readyAt, sent: { at, sticker } };
}

/** The opponents' sticker controls, each pressed while the storybook hides that seat's cards, opened from its plate. */
function storyStickerMutes(
    { menu, muted }: StoryStickers,
    seating: Seating,
    {
        toggleStickerMenu,
        toggleStickerMute,
    }: Pick<BoardStoryHandlers, "toggleStickerMenu" | "toggleStickerMute">,
): StickerMutesProps {
    return {
        onToggle: toggleStickerMute,
        onToggleMenu: toggleStickerMenu,
        seats: OPPONENT_SEATS.filter((seat) => seat < seating.mode.seatCount).map((seat) => ({
            muted: muted.includes(seat),
            open: menu === seat,
            position: seatPosition(seating, 0, seat),
            seat,
        })),
    };
}

/** The sticker state with `seat`'s cards hidden, or shown again. */
function toggledStoryMute(stickers: StoryStickers, seat: number): StoryStickers {
    const { muted } = stickers;
    return {
        ...stickers,
        muted: muted.includes(seat) ? muted.filter((kept) => kept !== seat) : [...muted, seat],
    };
}

export {
    NO_STORY_STICKERS,
    sentStoryStickers,
    storyBoardStickers,
    storyStickerMutes,
    storyStickerPicker,
    toggledStoryMute,
};
export type { StoryStickers };
