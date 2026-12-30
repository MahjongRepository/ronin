import { motionSettingStore } from "@ronin/shared/motion-setting";
import { type TemplateResult, html, nothing } from "lit-html";

import { t } from "@/i18n";

export const GAME_REOPEN_OFFER_MS = 3000;

const motionSetting = motionSettingStore();

export function gameLoaderTemplate(reopenGame: (() => void) | null): TemplateResult {
    const loading = t("common.loading");
    return html`
        <div class="page-loader-backdrop">
            <div id="page-loader"
                 role="status"
                 aria-label=${loading}
                 data-loading=${loading}
                 data-motion=${motionSetting.load().animations ? nothing : "off"}></div>
            ${
                reopenGame === null
                    ? nothing
                    : html`<button type="button" class="outline game-reopen-btn" @click=${reopenGame}>
                          ${t("room.open_game")}
                      </button>`
            }
        </div>
    `;
}
