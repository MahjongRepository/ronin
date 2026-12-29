import { placeConnectionNotice } from "@/connection-notice";

const dismissals = new Set<() => void>();

export function registerDialogDismissal(dismiss: () => void): void {
    dismissals.add(dismiss);
}

export function dismissLobbyDialogs(): void {
    for (const dismiss of dismissals) {
        dismiss();
    }
}

export interface LobbyDialogOptions {
    readonly draw: (dialog: HTMLDialogElement) => void;
    readonly onClose: () => void;
}

function closeOnOutsidePressAndClick(dialog: HTMLDialogElement): void {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (event) => {
        pressedOutside = event.target === dialog;
    });
    dialog.addEventListener("click", (event) => {
        const endsDoubleClick = event.detail > 1;
        if (pressedOutside && event.target === dialog && !endsDoubleClick) {
            dialog.close();
        }
    });
}

export function openLobbyDialog(options: LobbyDialogOptions): HTMLDialogElement {
    const dialog = document.createElement("dialog");
    dialog.className = "lobby-dialog";
    closeOnOutsidePressAndClick(dialog);
    dialog.addEventListener("close", () => {
        placeConnectionNotice();
        dialog.remove();
        options.onClose();
    });
    document.body.append(dialog);
    options.draw(dialog);
    dialog.showModal();
    placeConnectionNotice();
    return dialog;
}
