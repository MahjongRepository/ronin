import { type TemplateResult, html, nothing } from "lit-html";

import {
    type BoardNameplate,
    type BoardStickerMute,
    SEAT_POSITIONS,
    type SeatPosition,
} from "@/entities/table/model/board-types";
import { t } from "@/shared/i18n";

import { PlayerName } from "./player-name";
import { StickerMutedMark, type StickerMutesProps, stickerPlateFocusKey } from "./sticker-mutes";

/** Views the table from a seat, where pressing its plate does (a replay's); a live game's plates never view. */
type SeatView = (seat: SeatPosition) => void;

interface NameplateProps {
    readonly plate: BoardNameplate;
    readonly position: SeatPosition;
    readonly onView: SeatView | null;
    /** The seat's sticker control and what pressing the plate does to it; none for a seat that has none. */
    readonly stickers: {
        readonly mute: BoardStickerMute;
        readonly onToggleMenu: StickerMutesProps["onToggleMenu"];
    } | null;
}

/**
 * What a screen reader hears for a plate: its whole name, its seat's wind (shown in the centre), whose turn it is, its
 * score, its riichi, why its player is away, its stickers hidden, and where pressing it views from its seat or opens
 * its sticker control, that.
 */
function nameplateLabel({ onView, plate, position, stickers }: NameplateProps): string {
    const seat = plate.isDealer
        ? t("game.nameplate.dealer", { wind: plate.windName })
        : plate.windName;
    const marks = [
        plate.isCurrent ? t("game.nameplate.to_play") : null,
        t("game.result.points", { count: Number(plate.score) }),
        plate.isRiichi ? t("game.nameplate.riichi") : null,
        plate.away,
        stickers?.mute.muted === true ? t("game.nameplate.stickers_hidden") : null,
        pressWords(position, onView, stickers),
    ].filter((mark) => mark !== null);
    return [plate.name, seat, ...marks].join(t("list.separator"));
}

/**
 * What pressing a plate does: view from its seat (the bottom plate's is the seat viewed from, any other's is a
 * choice), else open its sticker control; null for a plate that takes no press.
 */
function pressWords(
    position: SeatPosition,
    onView: SeatView | null,
    stickers: NameplateProps["stickers"],
): string | null {
    if (onView !== null) {
        return t(position === "bottom" ? "game.nameplate.viewing" : "game.nameplate.view");
    }
    return stickers === null ? null : t("game.nameplate.sticker_options");
}

/**
 * A seat's badge: its player's name alone, its states each on its own channel so any of them combine: the
 * name's ink red while its player is away (the reason in its title and label), a bar along its bottom edge whose turn it
 * is, and a struck sticker before the name while its stickers are hidden. Its score is the centre's, on the seat's
 * side, which shows the other seats' scores as differences from its own while a pointer hovers the badge. Where
 * pressing it views the table from its seat (a replay's), it is a button; in a live game an opponent's is one while
 * stickers show, opening its sticker control, and any other badge takes no press.
 */
function Nameplate(props: NameplateProps): TemplateResult {
    const { onView, plate, position, stickers } = props;
    const classes = [
        "nameplate",
        `nameplate--${position}`,
        plate.isCurrent ? "nameplate--current" : "",
        plate.away === null ? "" : "nameplate--away",
        stickers?.mute.open === true ? "nameplate--open" : "",
    ]
        .filter(Boolean)
        .join(" ");
    const title =
        plate.away === null
            ? plate.name
            : t("game.nameplate.away_title", { name: plate.name, reason: plate.away });
    const pill = html`<span class="nameplate__pill"
        >${stickers?.mute.muted === true ? StickerMutedMark() : nothing}${PlayerName(plate.name, "nameplate__name")}</span
    >`;
    if (onView !== null) {
        return html`<button
            type="button"
            class=${classes}
            title=${title}
            aria-label=${nameplateLabel(props)}
            @click=${() => onView(position)}
        >
            ${pill}
        </button>`;
    }
    if (stickers !== null) {
        const { mute, onToggleMenu } = stickers;
        return html`<button
            type="button"
            class=${classes}
            title=${title}
            aria-label=${nameplateLabel(props)}
            aria-expanded=${mute.open ? "true" : "false"}
            data-focus-key=${stickerPlateFocusKey(mute.seat)}
            @click=${() => onToggleMenu(mute.seat)}
        >
            ${pill}
        </button>`;
    }
    return html`<div class=${classes} role="group" title=${title} aria-label=${nameplateLabel(props)}>
        ${pill}
    </div>`;
}

/**
 * The four seats' nameplates, by board position, each viewing from its own seat where a press views from one, else
 * opening its seat's sticker control where it has one.
 */
function Nameplates(
    plates: readonly [BoardNameplate, BoardNameplate, BoardNameplate, BoardNameplate],
    onView: SeatView | null,
    stickerMutes: StickerMutesProps | undefined,
): Readonly<Record<SeatPosition, TemplateResult>> {
    const [bottom, right, top, left] = SEAT_POSITIONS.map((position, index) => {
        const mute = stickerMutes?.seats.find((seat) => seat.position === position);
        const stickers =
            mute === undefined || stickerMutes === undefined
                ? null
                : { mute, onToggleMenu: stickerMutes.onToggleMenu };
        return Nameplate({ onView, plate: plates[index], position, stickers });
    });
    return { bottom, left, right, top };
}

export { Nameplates };
export type { SeatView };
