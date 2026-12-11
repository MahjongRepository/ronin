import { type TemplateResult, html, nothing } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";

import { type StickerPickerDisplay } from "@/entities/client/model/play-display";
import { STICKERS_FOCUS_KEY, STICKER_COOLDOWN_MS } from "@/entities/client/model/stickers";
import { SmileyIcon, type StickerFace } from "@/entities/table";
import { t } from "@/shared/i18n";

interface StickerPickerProps {
    readonly display: StickerPickerDisplay;
    readonly onToggleOpen: () => void;
    readonly onSend: (sticker: number) => void;
}

/** The cooldown's ring round the button, filling from the top over the cooldown. */
function CooldownRing(): TemplateResult {
    return html`<svg class="sticker-picker__ring" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10.5" />
    </svg>`;
}

function StickerButton(
    { face, label, sticker }: StickerFace,
    { character, ready }: StickerPickerDisplay,
    onSend: StickerPickerProps["onSend"],
): TemplateResult {
    return html`<button
        type="button"
        class="sticker-card sticker-card--${character} sticker-picker__sticker"
        dir="ltr"
        title=${label}
        aria-label=${label}
        ?disabled=${!ready}
        @click=${() => onSend(sticker)}
    >${face}</button>`;
}

/**
 * The seated player's sticker button by the cog: a smiley that opens a grid of the player's own character's stickers,
 * each a small square of its card as the board shows it, a click on one sending it; after a send it stays disabled
 * while a ring fills over the cooldown, each send drawing its ring afresh.
 */
function StickerPicker({ display, onSend, onToggleOpen }: StickerPickerProps): TemplateResult {
    const { cooldownUntil, open, ready, stickers } = display;
    return html`<div class="sticker-picker" style="--sticker-cooldown-ms: ${STICKER_COOLDOWN_MS}ms">
        <button
            type="button"
            class="secondary sticker-picker__toggle"
            title=${t("game.stickers.title")}
            aria-label=${t("game.stickers.title")}
            aria-expanded=${open ? "true" : "false"}
            aria-disabled=${ready ? "false" : "true"}
            data-focus-key=${STICKERS_FOCUS_KEY}
            ?disabled=${!ready}
            @click=${onToggleOpen}
        >
            ${SmileyIcon("sticker-picker__face")}${cooldownUntil === null ? nothing : keyed(cooldownUntil, CooldownRing())}
        </button>
        ${
            open
                ? html`<div class="sticker-picker__panel" role="group" aria-label=${t("game.stickers.label")}>
                      ${stickers.map((sticker) => StickerButton(sticker, display, onSend))}
                  </div>`
                : nothing
        }
    </div>`;
}

export { StickerPicker };
