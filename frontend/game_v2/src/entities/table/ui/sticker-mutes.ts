import { type TemplateResult, html } from "lit-html";

import {
    type BoardNameplate,
    type BoardStickerMute,
    SEAT_POSITIONS,
} from "@/entities/table/model/board-types";
import { t } from "@/shared/i18n";

import { SmileyIcon } from "./smiley-icon";

/** The opponents' sticker buttons and what pressing one does: hide that seat's stickers, or show them again. */
interface StickerMutesProps {
    readonly seats: readonly BoardStickerMute[];
    readonly onToggle: (seat: number) => void;
}

function StickerMuteButton(
    { muted, position, seat }: BoardStickerMute,
    plate: BoardNameplate,
    onToggle: StickerMutesProps["onToggle"],
): TemplateResult {
    const label = t("game.nameplate.hide_stickers", { name: plate.name });
    return html`<button
        type="button"
        class="board-sticker-mute board-sticker-mute--${position}"
        title=${label}
        aria-label=${label}
        aria-pressed=${muted ? "true" : "false"}
        @click=${() => onToggle(seat)}
    >
        ${SmileyIcon("board-sticker-mute__icon", muted)}
    </button>`;
}

/** Each opponent's sticker button, beside its plate's far end on the field side, pressed while its stickers are hidden. */
function StickerMutes(
    { onToggle, seats }: StickerMutesProps,
    plates: readonly BoardNameplate[],
): TemplateResult {
    return html`<div class="board-sticker-mutes">
        ${seats.map((mute) =>
            StickerMuteButton(mute, plates[SEAT_POSITIONS.indexOf(mute.position)], onToggle),
        )}
    </div>`;
}

export { StickerMutes };
export type { StickerMutesProps };
