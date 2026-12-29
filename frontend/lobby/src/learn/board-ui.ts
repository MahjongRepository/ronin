import { type Locale, pageLocale } from "@ronin/shared/locale";
import { type TileFace } from "@ronin/shared/tile-faces";
import { type TemplateResult, html, nothing } from "lit-html";

import boardEn from "@/learn/board/en.webp";
import boardJa from "@/learn/board/ja.webp";
import boardRu from "@/learn/board/ru.webp";
import { t } from "@/learn/i18n";
import { type BoardShot, SEATS } from "@/learn/lesson-state";

const BOARDS: Readonly<Record<Locale, string>> = { en: boardEn, ja: boardJa, ru: boardRu };

const SHOWN_WIND = "1z";

const SEAT_WINDS = {
    across: "2z",
    left: "3z",
    right: SHOWN_WIND,
    you: "4z",
} as const satisfies Readonly<Record<(typeof SEATS)[number], TileFace>>;

export function boardTemplate(
    shot: BoardShot,
    knowsWinds: boolean,
    windTemplate: (wind: TileFace) => TemplateResult,
): TemplateResult {
    function windOf(seat: (typeof SEATS)[number]): TemplateResult {
        const wind = SEAT_WINDS[seat];
        return html`<div data-seat=${seat}>
            ${
                knowsWinds || wind === SHOWN_WIND
                    ? windTemplate(wind)
                    : html`<span class="lesson-seat-wind">?</span>`
            }
        </div>`;
    }
    return html`<div class="lesson-board">
        <img src=${BOARDS[pageLocale()]} width="800" height="668" alt=${t("learn.board")} />
        ${shot === "winds" ? SEATS.map(windOf) : nothing}
    </div>`;
}
