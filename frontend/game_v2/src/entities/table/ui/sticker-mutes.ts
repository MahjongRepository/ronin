import { type TemplateResult, html, nothing, svg } from "lit-html";

import { atPosition } from "@/entities/table/lib/seat-position";
import { type BoardNameplate, type BoardStickerMute } from "@/entities/table/model/board-types";
import { t } from "@/shared/i18n";
import { focusOnFirstRender } from "@/shared/ui";

/**
 * What pressing an opponent's plate offers while stickers show: its sticker control opens over the board by the plate,
 * and pressing that control hides the seat's stickers, or shows them again.
 */
interface StickerMutesProps {
    readonly seats: readonly BoardStickerMute[];
    readonly onToggle: (seat: number) => void;
    /** Opens the seat's plate control, or closes it where it is open. */
    readonly onToggleMenu: (seat: number) => void;
}

/** The focus key an opponent's plate renders while it opens a sticker control, so closing that control focuses it back. */
function stickerPlateFocusKey(seat: number): string {
    return `sticker-plate-${seat}`;
}

/** A sticker's card with its corner folded, the sticker control's icon; `crossed` strikes it through, for hidden. */
function StickerIcon(className: string, crossed: boolean): TemplateResult {
    return html`<svg
        class=${className}
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
        stroke-linecap="round"
    >
        <path d="M5 4h14v10l-5 5H5z" />
        <path d="M19 14h-5v5" />
        ${crossed ? svg`<path d="M3 21L21 3" stroke-width="2.4" />` : nothing}
    </svg>`;
}

/** The mark a plate shows while its seat's stickers are hidden, whether or not its control is open. */
function StickerMutedMark(): TemplateResult {
    return StickerIcon("nameplate__muted", true);
}

/**
 * The open plate's sticker control, upright by the plate's far end on the field side, growing into the table: one
 * button that hides the seat's stickers, or shows them again, saying which in words and by its icon. It takes the
 * focus as it opens, once, so a keyboard reaches it next; Escape gives it back to the plate.
 */
function PlateStickerMenu(
    { muted, position, seat }: BoardStickerMute,
    plate: BoardNameplate,
    onToggle: StickerMutesProps["onToggle"],
): TemplateResult {
    const label = t(muted ? "game.nameplate.show_stickers" : "game.nameplate.hide_stickers", {
        name: plate.name,
    });
    return html`<div class="plate-menu plate-menu--${position}">
        <button
            type="button"
            class="plate-menu__mute"
            aria-label=${label}
            ${focusOnFirstRender()}
            @click=${() => onToggle(seat)}
        >
            ${StickerIcon("plate-menu__icon", !muted)}<span
                >${t(muted ? "game.plate.show_stickers" : "game.plate.hide_stickers")}</span
            >
        </button>
    </div>`;
}

/** The sticker control of the plate the player opened, if any. */
function StickerMenus(
    { onToggle, seats }: StickerMutesProps,
    plates: readonly BoardNameplate[],
): TemplateResult | typeof nothing {
    const open = seats.find((mute) => mute.open);
    const plate = open && atPosition(plates, open.position);
    return open === undefined || plate === undefined
        ? nothing
        : PlateStickerMenu(open, plate, onToggle);
}

export { StickerMenus, StickerMutedMark, stickerPlateFocusKey };
export type { StickerMutesProps };
