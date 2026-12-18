import "@/styles/board-preview-page.scss";
import { type TemplateResult, html, nothing, render } from "lit-html";

import { PageRotatePanel } from "@/entities/client";
import { GameBoard, sampleBoardState } from "@/entities/table";
import { getLobbySettingsUrl } from "@/shared/config";
import { type WindScript, t } from "@/shared/i18n";
import { type SetBoardAppearance, cancelTableImageLoads } from "@/shared/lib";
import { BoardSettingsRows, focusOnFirstRender, keepTabInside } from "@/shared/ui";

export interface BoardPreviewDeps {
    readonly setBoardAppearance: SetBoardAppearance;
    readonly setWinds: (script: WindScript) => void;
}

interface PreviewHandlers {
    readonly onBoardAppearance: SetBoardAppearance;
    readonly onWinds: (script: WindScript) => void;
    readonly onHold: (held: boolean) => void;
}

const MENU_BLOCK = "game-menu";
const HOLD_KEYS: ReadonlySet<string> = new Set([" ", "Enter"]);

function onDialogKeydown(event: KeyboardEvent): void {
    if (event.key === "Tab") {
        keepTabInside(event);
    }
}

function HoldButton(onHold: (held: boolean) => void): TemplateResult {
    function onPointerdown(event: PointerEvent): void {
        if (
            !event.isPrimary ||
            event.button !== 0 ||
            !(event.currentTarget instanceof HTMLElement)
        ) {
            return;
        }
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        onHold(true);
    }
    function onRelease(): void {
        onHold(false);
    }
    function onKeydown(event: KeyboardEvent): void {
        if (!HOLD_KEYS.has(event.key)) {
            return;
        }
        event.preventDefault();
        if (!event.repeat) {
            onHold(true);
        }
    }
    function onKeyup(event: KeyboardEvent): void {
        if (HOLD_KEYS.has(event.key)) {
            event.preventDefault();
            onHold(false);
        }
    }
    return html`<button
        type="button"
        class="secondary board-preview__hold"
        @pointerdown=${onPointerdown}
        @pointerup=${onRelease}
        @pointercancel=${onRelease}
        @lostpointercapture=${onRelease}
        @contextmenu=${(event: Event) => event.preventDefault()}
        @keydown=${onKeydown}
        @keyup=${onKeyup}
        @blur=${onRelease}
    >${t("board_preview.hold")}</button>`;
}

/**
 * The board's settings over a sample board, as a modal: the rows apply at once and redraw the board, the hold button
 * clears the panel and its dim while it is held, and Done goes back to the lobby's settings. Escape does nothing: the
 * page has nothing to close to.
 */
function BoardPreviewDialog(held: boolean, handlers: PreviewHandlers): TemplateResult {
    return html`<div
        class="board-preview ${held ? "board-preview--held" : ""}"
        role="dialog"
        aria-modal="true"
        aria-label=${t("game.settings.tab.board")}
        tabindex="-1"
        ${focusOnFirstRender()}
        @keydown=${onDialogKeydown}
    >
        <p class="board-preview__title">${t("game.settings.tab.board")}</p>
        <div class="board-preview__rows">
            ${BoardSettingsRows(MENU_BLOCK, {
                onBoardAppearance: handlers.onBoardAppearance,
                onWinds: handlers.onWinds,
            })}
        </div>
        <div class="board-preview__actions">
            ${HoldButton(handlers.onHold)}
            <a class="board-preview__done" role="button" href=${getLobbySettingsUrl("board")}>${t("board_preview.done")}</a>
        </div>
    </div>`;
}

function BoardPreviewPage(held: boolean, handlers: PreviewHandlers): TemplateResult {
    return html`${PageRotatePanel()}<div class="board-page">
        <div class="board-page__board">${GameBoard({
            debug: false,
            inert: true,
            overlay: BoardPreviewDialog(held, handlers),
            state: sampleBoardState(),
        })}</div>
    </div>`;
}

export function mountBoardPreview(host: HTMLElement, deps: BoardPreviewDeps): () => void {
    let held = false;

    function draw(): void {
        render(BoardPreviewPage(held, handlers), host);
    }

    const handlers: PreviewHandlers = {
        onBoardAppearance: (change) => {
            deps.setBoardAppearance(change);
            draw();
        },
        onHold: (next) => {
            if (next !== held) {
                held = next;
                draw();
            }
        },
        onWinds: (script) => {
            deps.setWinds(script);
            draw();
        },
    };

    draw();
    return () => {
        cancelTableImageLoads();
        render(nothing, host);
    };
}
