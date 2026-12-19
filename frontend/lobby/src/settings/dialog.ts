import { type Locale } from "@ronin/shared/locale";
import { type MountedView } from "@ronin/shared/router";
import { type TemplateResult, html, render } from "lit-html";

import { t } from "@/i18n";
import { openLobbyDialog, registerDialogDismissal } from "@/lobby-dialog";
import { mountSettingsView } from "@/settings";

export interface SettingsDialog {
    readonly open: () => void;
    readonly rerender: () => void;
}

interface ShownSettings {
    readonly dialog: HTMLDialogElement;
    readonly view: MountedView;
}

const TITLE_ID = "settings-dialog-title";

function closeIcon(): TemplateResult {
    return html`<svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
    >
        <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>`;
}

function frameTemplate(onClose: () => void): TemplateResult {
    return html`<div class="lobby-dialog__panel settings-dialog">
        <header class="settings-dialog__header">
            <h2 id=${TITLE_ID}>${t("settings.title")}</h2>
            <button
                type="button"
                class="settings-dialog__close"
                aria-label=${t("common.close")}
                @click=${onClose}
            >
                ${closeIcon()}
            </button>
        </header>
        <div class="settings-dialog__body"></div>
    </div>`;
}

function drawFrame(dialog: HTMLDialogElement): void {
    render(
        frameTemplate(() => dialog.close()),
        dialog,
    );
}

function mountBody(dialog: HTMLDialogElement, setLanguage: (locale: Locale) => void): MountedView {
    const body = dialog.querySelector<HTMLElement>(".settings-dialog__body");
    if (body === null) {
        throw new Error("settings dialog has no body");
    }
    return mountSettingsView(body, new URL("/settings", window.location.href), {
        presentation: "dialog",
        setLanguage,
    });
}

export function createSettingsDialog(setLanguage: (locale: Locale) => void): SettingsDialog {
    let shown: ShownSettings | null = null;

    function open(): void {
        if (shown !== null) {
            return;
        }
        const dialog = openLobbyDialog({
            draw: (element) => {
                element.setAttribute("aria-labelledby", TITLE_ID);
                drawFrame(element);
            },
            onClose: () => {
                shown?.view.unmount();
                shown = null;
            },
        });
        shown = { dialog, view: mountBody(dialog, setLanguage) };
    }

    function rerender(): void {
        if (shown !== null) {
            drawFrame(shown.dialog);
            shown.view.rerender();
        }
    }

    registerDialogDismissal(() => shown?.dialog.close());
    return { open, rerender };
}
