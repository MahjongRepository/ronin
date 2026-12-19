import { type Locale } from "@ronin/shared/locale";
import { type MountedView } from "@ronin/shared/router";
import { type TemplateResult, html, render } from "lit-html";

import { t } from "@/i18n";
import { openLobbyDialog, registerDialogDismissal } from "@/lobby-dialog";
import { mountSettingsView } from "@/settings";

export interface SettingsDialog {
    readonly claimPop: () => boolean;
    readonly open: () => void;
    readonly rerender: () => void;
}

interface ShownSettings {
    readonly dialog: HTMLDialogElement;
    readonly view: MountedView;
}

interface DialogHistoryEntry {
    readonly id: string;
    readonly open: boolean;
}

const TITLE_ID = "settings-dialog-title";

function newEntryId(): string {
    return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

function isDialogHistoryEntry(entry: unknown): entry is DialogHistoryEntry {
    return (
        typeof entry === "object" &&
        entry !== null &&
        "id" in entry &&
        typeof entry.id === "string" &&
        "open" in entry &&
        typeof entry.open === "boolean"
    );
}

function currentDialogEntry(): DialogHistoryEntry | null {
    const state: unknown = window.history.state;
    if (typeof state !== "object" || state === null || !("settingsDialog" in state)) {
        return null;
    }
    return isDialogHistoryEntry(state.settingsDialog) ? state.settingsDialog : null;
}

function pushDialogEntries(id: string): void {
    window.history.replaceState({ settingsDialog: { id, open: false } }, "");
    window.history.pushState({ settingsDialog: { id, open: true } }, "");
}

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
    let ownedId: string | null = null;

    function ownedEntry(): DialogHistoryEntry | null {
        const entry = currentDialogEntry();
        return entry !== null && entry.id === ownedId ? entry : null;
    }

    function show(): void {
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
                if (ownedEntry()?.open) {
                    window.history.back();
                }
            },
        });
        shown = { dialog, view: mountBody(dialog, setLanguage) };
    }

    function open(): void {
        ownedId = newEntryId();
        pushDialogEntries(ownedId);
        show();
    }

    function claimPop(): boolean {
        const entry = ownedEntry();
        if (entry === null) {
            return false;
        }
        if (entry.open) {
            show();
        } else {
            shown?.dialog.close();
        }
        return true;
    }

    function dismissLeavingHistoryAlone(): void {
        ownedId = null;
        shown?.dialog.close();
    }

    function rerender(): void {
        if (shown !== null) {
            drawFrame(shown.dialog);
            shown.view.rerender();
        }
    }

    registerDialogDismissal(dismissLeavingHistoryAlone);
    return { claimPop, open, rerender };
}
