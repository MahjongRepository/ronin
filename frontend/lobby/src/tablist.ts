function nextTabIndex(key: string, current: number, count: number): number | null {
    switch (key) {
        case "ArrowLeft": {
            return (current - 1 + count) % count;
        }
        case "ArrowRight": {
            return (current + 1) % count;
        }
        case "Home": {
            return 0;
        }
        case "End": {
            return count - 1;
        }
        default: {
            return null;
        }
    }
}

export function selectTabByKey(event: KeyboardEvent): void {
    const { altKey, ctrlKey, currentTarget, key, metaKey, shiftKey } = event;
    const { activeElement } = document;
    if (altKey || ctrlKey || metaKey || shiftKey) {
        return;
    }
    if (!(currentTarget instanceof HTMLElement && activeElement instanceof HTMLElement)) {
        return;
    }
    const tabs = [...currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
    const current = tabs.indexOf(activeElement);
    const next = current === -1 ? null : nextTabIndex(key, current, tabs.length);
    const tab = next === null ? undefined : tabs[next];
    if (tab === undefined) {
        return;
    }
    event.preventDefault();
    tab.focus();
    tab.click();
}
