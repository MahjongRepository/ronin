import { type MountedView } from "@ronin/shared/router";
import { html, render } from "lit-html";

import { achievementsFrame } from "@/app/achievements-loading";
import { SETTINGS_PATH } from "@/app/chrome-ui";
import { t, tParts } from "@/i18n";

export function mountAchievementsHidden(host: HTMLElement): MountedView {
    function draw(): void {
        document.title = t("page.title.with_page", { page: t("nav.achievements") });
        const settings = html`<a href=${SETTINGS_PATH}>${t("nav.achievements_hidden_link")}</a>`;
        render(
            achievementsFrame(
                false,
                html`<div class="lobby-empty lobby-empty--boxed">
                    <p class="lobby-empty-title">${t("nav.achievements_hidden")}</p>
                    <p class="lobby-empty-hint">${tParts("nav.achievements_hidden_hint", { settings })}</p>
                </div>`,
            ),
            host,
        );
    }
    draw();
    return { rerender: draw, unmount: () => {} };
}
