import { type CharacterId, characterName } from "@ronin/shared/characters";
import { type TemplateResult } from "lit-html";

import { STICKER_COOLDOWN_MS, StickerPicker } from "@/entities/client";
import {
    type BoardStickers,
    STICKER_MS,
    type SeatSticker,
    boardStickers,
    characterStickerFaces,
} from "@/entities/table";
import { type Clock } from "@/shared/clock";

/** The character the board storybook's viewer plays, whose set its sticker button offers. */
const VIEWER_CHARACTER: CharacterId = 1;

/** A sticker at every seat at once, the viewer's own included, from both characters' sets, the widest face among them. */
const HELD_STICKERS: readonly SeatSticker[] = [
    { at: 0, character: VIEWER_CHARACTER, lateMs: 0, seat: 0, sticker: 2 },
    { at: 0, character: 2, lateMs: 0, seat: 1, sticker: 6 },
    { at: 0, character: 1, lateMs: 0, seat: 2, sticker: 5 },
    { at: 0, character: 2, lateMs: 0, seat: 3, sticker: 5 },
];

/**
 * The viewer's sticker button as the storybook plays it: whether its picker is open, the sticker it last sent while
 * that card shows, and when its cooldown ends; null for none.
 */
interface StoryStickers {
    readonly open: boolean;
    readonly sent: { readonly sticker: number; readonly at: number } | null;
    readonly readyAt: number | null;
}

const NO_STORY_STICKERS: StoryStickers = { open: false, readyAt: null, sent: null };

/**
 * The cards the board shows: the held sticker at every seat when the story asks for them, the viewer's sent one in
 * place of its own while it shows.
 */
function storyBoardStickers(held: boolean, { sent }: StoryStickers): BoardStickers {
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
    const kept = (held ? HELD_STICKERS : []).filter((card) => own.length === 0 || card.seat !== 0);
    return boardStickers([...kept, ...own], 0);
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
): StoryStickers {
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

export { NO_STORY_STICKERS, sentStoryStickers, storyBoardStickers, storyStickerPicker };
export type { StoryStickers };
