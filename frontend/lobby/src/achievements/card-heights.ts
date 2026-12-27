export interface CardHeights {
    readonly release: () => void;
    readonly stop: () => void;
}

export function trackCardHeights(host: HTMLElement): CardHeights {
    const held = new Map<Element, readonly HTMLElement[]>();
    const listeners = new AbortController();

    function release(): void {
        for (const card of [...held.values()].flat()) {
            card.style.minHeight = "";
        }
        held.clear();
    }

    function holdListOf({ target }: Event): void {
        const summary = target instanceof Element ? target.closest("summary") : null;
        const list = summary?.closest(".achievement-plates") ?? null;
        if (list === null || held.has(list) || list.querySelector("details[open]") !== null) {
            return;
        }
        const cards = [...list.querySelectorAll<HTMLElement>(".achievement-item")];
        const heights = cards.map((card) => card.getBoundingClientRect().height);
        for (const [index, card] of cards.entries()) {
            card.style.minHeight = `${String(heights[index])}px`;
        }
        held.set(list, cards);
    }

    host.addEventListener("click", holdListOf, { capture: true, signal: listeners.signal });
    window.addEventListener("resize", release, { signal: listeners.signal });
    return {
        release,
        stop: () => {
            listeners.abort();
            release();
        },
    };
}
