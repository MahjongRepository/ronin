export function dropTextSelection(): void {
    window.getSelection()?.removeAllRanges();
}

function isOnText({ target }: MouseEvent): boolean {
    return (
        target instanceof Element &&
        target.closest("button, .tile") === null &&
        [...target.childNodes].some((node) => node instanceof Text && node.data.trim() !== "")
    );
}

function selectOnlyFromText(event: MouseEvent): void {
    if (event.detail > 1 && !isOnText(event)) {
        event.preventDefault();
    }
}

export function limitDoubleClicksToText(): () => void {
    document.addEventListener("mousedown", selectOnlyFromText);
    return () => {
        document.removeEventListener("mousedown", selectOnlyFromText);
    };
}
