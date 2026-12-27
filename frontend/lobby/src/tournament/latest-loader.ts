export interface LatestLoader {
    readonly dispose: () => void;
    readonly refresh: () => void;
}

export function createLatestLoader<Answer>(
    fetchAnswer: () => Promise<Answer>,
    show: (answer: Answer) => void,
): LatestLoader {
    let disposed = false;
    let isLoading = false;
    let isStale = false;

    async function load(): Promise<void> {
        isStale = false;
        const answer = await fetchAnswer();
        if (disposed) {
            return;
        }
        if (isStale) {
            await load();
            return;
        }
        isLoading = false;
        show(answer);
    }

    return {
        dispose: () => {
            disposed = true;
        },
        refresh: () => {
            isStale = true;
            if (!isLoading) {
                isLoading = true;
                void load();
            }
        },
    };
}
