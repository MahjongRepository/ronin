import { pageLocale } from "./locale";

const MINUS = "\u2212";

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(pageLocale(), options).format(value).replace("-", MINUS);
}

export function formatList(items: readonly string[]): string {
    return new Intl.ListFormat(pageLocale(), { type: "conjunction" }).format(items);
}

export function formatTime(date: Date): string {
    return date.toLocaleTimeString(pageLocale(), { hour: "2-digit", minute: "2-digit" });
}

export function formatDate(date: Date): string {
    return new Intl.DateTimeFormat(pageLocale(), {
        day: "numeric",
        month: "short",
        year: "numeric",
    }).format(date);
}

export function formatUtcDay(day: string, month: "long" | "short", hasYear: boolean): string {
    return new Intl.DateTimeFormat(pageLocale(), {
        day: "numeric",
        month,
        timeZone: "UTC",
        ...(hasYear ? { year: "numeric" } : {}),
    }).format(new Date(day));
}

export function formatZonedDateTime(date: Date): string {
    return new Intl.DateTimeFormat(pageLocale(), {
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
        timeZoneName: "short",
        year: "numeric",
    }).format(date);
}

export function formatDateTime(date: Date): string {
    return new Intl.DateTimeFormat(pageLocale(), {
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
    }).format(date);
}
