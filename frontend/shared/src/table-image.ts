import { localStore } from "./local-store";

const IMAGE_PROPERTY = "--ronin-table-image";
const IMAGE_KEY = "ronin.v2.table-image";

function parsedUrl(value: string): URL | null {
    try {
        return new URL(value.trim());
    } catch {
        return null;
    }
}

export function normalizeTableImage(value: string): string | null {
    const parsed = parsedUrl(value);
    return parsed?.protocol === "https:" && parsed.username === "" && parsed.password === ""
        ? parsed.href.replaceAll("\\", "%5C").replaceAll('"', "%22")
        : null;
}

export type TableImageError = "not_https" | "not_image";

export type TableImageLoad =
    | { readonly kind: "loaded"; readonly href: string }
    | { readonly kind: "failed"; readonly error: TableImageError }
    | { readonly kind: "superseded" };

const attempts = { latest: 0 };
const shown: { href: string | null } = { href: null };

const store = localStore<string | null>(
    IMAGE_KEY,
    (stored) => (typeof stored === "string" ? normalizeTableImage(stored) : null),
    null,
);

export function pageTableImage(): string | null {
    return shown.href;
}

export function cancelTableImageLoads(): void {
    attempts.latest += 1;
}

function showTableImage(href: string | null): void {
    shown.href = href;
    const { style } = document.documentElement;
    if (href === null) {
        style.removeProperty(IMAGE_PROPERTY);
        return;
    }
    style.setProperty(IMAGE_PROPERTY, `url("${href}")`);
}

function forgetTableImage(): void {
    try {
        localStorage.removeItem(IMAGE_KEY);
    } catch {
        return;
    }
}

export function applyTableImage(value: string | null): void {
    cancelTableImageLoads();
    if (value === null) {
        showTableImage(null);
        forgetTableImage();
        return;
    }
    const href = normalizeTableImage(value);
    if (href !== null) {
        showTableImage(href);
        store.save(href);
    }
}

export function restoreTableImage(): void {
    showTableImage(store.load());
}

export function preloadTableImage(
    value: string,
    createImage: () => HTMLImageElement = () => new Image(),
): Promise<TableImageLoad> {
    cancelTableImageLoads();
    const attempt = attempts.latest;
    const href = normalizeTableImage(value);
    if (href === null) {
        const error = parsedUrl(value)?.protocol === "https:" ? "not_image" : "not_https";
        return Promise.resolve({ error, kind: "failed" });
    }
    return new Promise((resolve) => {
        function settle(outcome: TableImageLoad): void {
            resolve(attempt === attempts.latest ? outcome : { kind: "superseded" });
        }
        const image = createImage();
        image.referrerPolicy = "no-referrer";
        image.addEventListener("load", () => settle({ href, kind: "loaded" }), { once: true });
        image.addEventListener("error", () => settle({ error: "not_image", kind: "failed" }), {
            once: true,
        });
        image.src = href;
    });
}
