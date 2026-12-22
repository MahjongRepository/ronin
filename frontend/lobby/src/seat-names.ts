import { type TemplateResult, html } from "lit-html";

import { type GameMode } from "@/game-modes";
import { t } from "@/i18n";
import { statsPathOfPlayer } from "@/stats/state";

function seatNameTemplate(name: string, mode: GameMode | null): TemplateResult {
    const statsPath = statsPathOfPlayer(name, mode);
    return statsPath === null
        ? html`<span class="seat-name" title=${name}>${name}</span>`
        : html`<span class="seat-name" title=${name}><a href=${statsPath}>${name}</a></span>`;
}

export function seatNamesTemplate(
    seats: readonly (string | null)[],
    mode: GameMode | null,
): TemplateResult {
    return html`<span class="seat-names">
        ${seats.map((name) =>
            name === null
                ? html`<span class="seat-name seat-name--free"
                      ><span class="lobby-visually-hidden">${t("seat.free")}</span></span
                  >`
                : seatNameTemplate(name, mode),
        )}
    </span>`;
}
