export const EARLIEST_START = "2000-01-01T00:00";
export const LATEST_START = "2099-12-31T23:59";

export function toEpochDate(seconds: number | null): Date | null {
    return seconds === null ? null : new Date(seconds * 1000);
}

export function isUpcoming(startsAt: Date | null, finishedAt: Date | null): boolean {
    return startsAt !== null && finishedAt === null && startsAt.getTime() > Date.now();
}

/** The epoch seconds of a `datetime-local` input's value, which is in the browser's time zone; null while it is empty. */
export function readStartInput(value: string): number | null {
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? null : time / 1000;
}

function padded(value: number, length = 2): string {
    return String(value).padStart(length, "0");
}

/** The inverse of `readStartInput`, exact even for the year 0002 a half-typed 2027 goes through. */
export function startInputValue(startsAt: number | null): string {
    const date = toEpochDate(startsAt);
    if (date === null) {
        return "";
    }
    const day = [
        padded(date.getFullYear(), 4),
        padded(date.getMonth() + 1),
        padded(date.getDate()),
    ];
    return `${day.join("-")}T${padded(date.getHours())}:${padded(date.getMinutes())}`;
}
