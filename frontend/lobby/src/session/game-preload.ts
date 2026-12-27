const GAME_ASSETS_META = "ronin-game-assets";

let started = false;

function savesData(): boolean {
    const { connection } = navigator as { connection?: { readonly saveData?: boolean } };
    return connection?.saveData === true;
}

function readGameAssets(): string[] {
    const content = document.querySelector<HTMLMetaElement>(
        `meta[name="${GAME_ASSETS_META}"]`,
    )?.content;
    return content?.split(" ").filter(Boolean) ?? [];
}

async function loadOneByOne([url, ...rest]: readonly string[]): Promise<void> {
    if (url === undefined) {
        return;
    }
    const response = await fetch(url, { priority: "low" });
    if (!response.ok) {
        throw new Error(`${url} answered ${response.status}`);
    }
    await response.arrayBuffer();
    await loadOneByOne(rest);
}

export function preloadGameOnce(): void {
    if (started || savesData()) {
        return;
    }
    started = true;
    loadOneByOne(readGameAssets()).catch((error: unknown) => {
        console.warn("The game's files were not preloaded:", error);
    });
}
