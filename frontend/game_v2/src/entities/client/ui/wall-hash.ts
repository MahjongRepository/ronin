import { type TemplateResult, html, nothing } from "lit-html";

import { type PlayCommand, type WallHashCopyOutcome } from "@/entities/client/model/play-ui";
import { PANEL_CONTROL_FOCUS_KEY } from "@/entities/table";
import { wallCheckUrl } from "@/shared/config";
import { type MessageKey, t } from "@/shared/i18n";
import { focusOnFirstRender, keepTabInside } from "@/shared/ui";

const CLOSE: PlayCommand = { kind: "close_wall_hash" };

const COPY_NOTICES: Readonly<Record<WallHashCopyOutcome, MessageKey>> = {
    copied: "game.wall_hash.copied",
    failed: "game.wall_hash.copy_failed",
};

export function WallHash(
    { copy, hash }: { readonly copy: WallHashCopyOutcome | null; readonly hash: string },
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    function onKeydown(event: KeyboardEvent): void {
        if (event.key === "Tab") {
            keepTabInside(event);
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            onCommand(CLOSE);
        }
    }
    return html`<div
        class="wall-hash"
        role="dialog"
        aria-modal="true"
        aria-label=${t("game.wall_hash.title")}
        tabindex="-1"
        @keydown=${onKeydown}
    >
        <header class="wall-hash__head">
            <p class="wall-hash__title">${t("game.wall_hash.title")}</p>
            <p class="wall-hash__status" role="status">${copy === null ? nothing : t(COPY_NOTICES[copy])}</p>
            <button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="secondary wall-hash__close" ${focusOnFirstRender()} @click=${() => onCommand(CLOSE)}>
                ${t("common.close")}
            </button>
        </header>
        <p class="wall-hash__detail">${t("game.wall_hash.detail")}</p>
        <p class="wall-hash__value">${hash}</p>
        <div class="wall-hash__actions">
            <button type="button" class="wall-hash__copy" @click=${() => onCommand({ hash, kind: "copy_wall_hash" })}>
                ${t("game.wall_hash.copy")}
            </button>
            <a class="secondary" role="button" href=${wallCheckUrl()} target="_blank" rel="noopener">${t("game.wall_hash.check")}</a>
        </div>
    </div>`;
}
