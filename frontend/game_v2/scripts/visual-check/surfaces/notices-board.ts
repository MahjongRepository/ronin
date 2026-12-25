import { type Page } from "playwright";

import { type BoardMeasure } from "../board-measure.ts";
import { type Box, EPSILON, MIN_ACTION_SIZE, contains, describeBox, intersects } from "../boxes.ts";
import { type BoardRun, type PageReport } from "../model.ts";

export const SHOW_ALL = ".board-notice__more";
/** The least width of the notices' own place, in its notices' ems: a few words a line, never a column of single words. */
const MIN_NOTICE_MEASURE = 7.5;

/**
 * A notice, a system message, may cover the table and a panel over the board, standing on top, but never the
 * decision's buttons and timer, the panel's controls or the cog, however long it stays.
 */
function checkNotices(notices: readonly Box[], board: BoardMeasure, report: PageReport): void {
    const covered = [
        ...(board.decisionBand?.buttons ?? []),
        ...(board.timer === null ? [] : [board.timer]),
        ...(board.overlay?.controls ?? []),
        ...board.menu,
    ];
    const over = notices.filter((notice) => covered.some((box) => intersects(notice, box)));
    report.expect(
        over.length === 0,
        `notice(s) over a decision button, the timer, the panel's controls or the cog: ${over.map(describeBox).join(", ")}`,
    );
    const outside = notices.filter((notice) => !contains(board.board, notice));
    report.expect(outside.length === 0, `${outside.length} notice(s) off the board`);
}

/** One notice's clamp as drawn: its lines, what its text shows and holds, its "Show all" and its box. */
interface NoticeClamp {
    readonly id: string;
    readonly clampable: boolean;
    /** A toast's words cut short on its two lines by their ellipsis. */
    readonly cut: boolean;
    /** A desktop's two-line toast, which clamps where its words run past its two lines or it stands for notices left out. */
    readonly toast: boolean;
    /** Left out of a place too short for the stack, its "Show all" on the last one shown standing for it. */
    readonly left: boolean;
    readonly lines: number | null;
    readonly shownHeight: number;
    /** A clamped text's scroll height, a whole one's text as laid out, which its way out's target never adds to. */
    readonly wholeHeight: number;
    readonly lineHeight: number;
    readonly showAll: boolean;
    readonly height: number;
    readonly withinWidth: boolean;
}

/** The notices' place: each notice's clamp, and whether the place hides any of its stack. */
interface PlaceClamp {
    readonly notices: readonly NoticeClamp[];
    readonly overflows: boolean;
    /** It holds a replay's status under the notices, which may scroll its own way. */
    readonly status: boolean;
    /** Its width in its notices' ems, or null where it is the reserve over a phone's panel. */
    readonly measure: number | null;
}

export function measureClamp(page: Page): Promise<PlaceClamp | null> {
    return page.evaluate((showAll) => {
        const holder = document.querySelector(".game-board .board-notices");
        const apart = holder !== null && getComputedStyle(holder).display === "contents";
        const place = apart ? holder.querySelector(".board-notices__list") : holder;
        if (place === null) {
            return null;
        }
        const notices = [...place.querySelectorAll(".board-notice")].map((notice) => {
            const body = notice.querySelector(".board-notice__body");
            const more = notice.querySelector(showAll);
            const lines =
                notice.getAttribute("data-clamped") === null
                    ? null
                    : Number(getComputedStyle(notice).getPropertyValue("--notice-lines"));
            const box = notice.getBoundingClientRect();
            const room = place.getBoundingClientRect();
            const text = document.createRange();
            if (body !== null) {
                text.selectNodeContents(body);
            }
            const textHeight =
                text.getBoundingClientRect().bottom - (body?.getBoundingClientRect().top ?? 0);
            const words = notice.querySelector(".board-notice__words");
            return {
                clampable: more !== null,
                cut: words !== null && words.scrollHeight > words.clientHeight + 1,
                height: box.height,
                id: notice.getAttribute("data-notice") ?? "",
                left: notice.hasAttribute("data-overflow"),
                lineHeight:
                    body === null ? 0 : Number.parseFloat(getComputedStyle(body).lineHeight),
                lines,
                showAll: more !== null && more.getBoundingClientRect().height > 0,
                shownHeight: body?.clientHeight ?? 0,
                toast: apart,
                wholeHeight: lines === null ? textHeight : (body?.scrollHeight ?? 0),
                withinWidth: box.left >= room.left - 1 && box.right <= room.right + 1,
            };
        });
        const board = place.closest(".game-board")?.getBoundingClientRect();
        const room = place.getBoundingClientRect();
        const first = place.querySelector(".board-notice");
        const reserve = board !== undefined && room.left > board.left + board.width / 2;
        return {
            measure:
                first === null || reserve
                    ? null
                    : room.width / Number.parseFloat(getComputedStyle(first).fontSize),
            notices,
            overflows: place.scrollHeight > place.clientHeight + 1,
            status: !apart && place.querySelector(".replay-status") !== null,
        };
    }, SHOW_ALL);
}

/**
 * One notice the board may open whole: shown whole with no "Show all", or clamped to whole lines (hiding some, unless
 * it stands for notices left out after it or is a toast, whose two lines its words overran) with "Show all" and at
 * least a tap target's height.
 */
function checkNoticeClamp(notice: NoticeClamp, standsForMore: boolean, report: PageReport): void {
    if (notice.lines === null) {
        report.expect(
            notice.wholeHeight <= notice.shownHeight + EPSILON && !notice.cut && !notice.showAll,
            `the ${notice.id} notice hides part of its text with no "Show all"`,
        );
        return;
    }
    const wholeLines =
        Math.abs(notice.shownHeight - notice.lines * notice.lineHeight) <= EPSILON + 0.5;
    report.expect(
        wholeLines &&
            (standsForMore || notice.toast || notice.wholeHeight > notice.shownHeight + EPSILON),
        `the ${notice.id} notice is clamped to ${notice.shownHeight}px of its ${notice.wholeHeight}px, not ${notice.lines} whole line(s) of ${notice.lineHeight}px`,
    );
    report.expect(
        notice.showAll && notice.height >= MIN_ACTION_SIZE - EPSILON,
        `the clamped ${notice.id} notice shows no "Show all", or is under ${MIN_ACTION_SIZE}px high (${notice.height}px)`,
    );
}

/**
 * A notice the board may open whole shows its text whole, or, clamped, whole lines of it with "Show all" (the notice,
 * its target, at least 40px high); and a stack of such notices fits its place, never scrolled or cut, nor any notice
 * wider than the place. A lone toast, a system message, may run past its place's foot over the table.
 */
function checkClamp(place: PlaceClamp, report: PageReport): void {
    report.expect(
        place.measure === null || place.measure >= MIN_NOTICE_MEASURE - 0.01,
        `the notices' place is ${place.measure?.toFixed(1)}em wide, under ${MIN_NOTICE_MEASURE}em: its notices break into word columns`,
    );
    const shown = place.notices.filter((notice) => !notice.left);
    const leftOut = place.notices.length - shown.length;
    const last = shown.at(-1);
    const wide = shown.filter((notice) => !notice.withinWidth).map((notice) => notice.id);
    report.expect(
        wide.length === 0,
        `notice(s) wider than their place, cut at its side: ${wide.join(", ")}`,
    );
    if (leftOut > 0) {
        report.expect(
            last?.showAll === true,
            `${leftOut} notice(s) left out of their place with no "Show all" on the last one shown`,
        );
    }
    const clampable = shown.filter((notice) => notice.clampable);
    for (const notice of clampable) {
        checkNoticeClamp(notice, leftOut > 0 && notice === last, report);
    }
    const loneToast = shown.length === 1 && shown.every((notice) => notice.toast);
    if (clampable.length > 0 && clampable.length === shown.length && !place.status && !loneToast) {
        report.expect(
            !place.overflows,
            "the notices' place scrolls: its stack does not fit it, clamped",
        );
    }
}

/** The boxes of the notices a player sees: neither left out of their place nor hidden under their open sheet. */
function measureShownNotices(page: Page): Promise<readonly Box[]> {
    return page.evaluate(() =>
        [...document.querySelectorAll(".game-board .board-notice:not([data-overflow])")]
            .filter((notice) => getComputedStyle(notice).visibility !== "hidden")
            .map((notice) => {
                const rect = notice.getBoundingClientRect();
                return {
                    height: rect.height,
                    left: rect.left + window.scrollX,
                    top: rect.top + window.scrollY,
                    width: rect.width,
                };
            }),
    );
}

/** A notice's way out as a tap finds it: its target's box, whether taps reach it there, and whether it reaches past. */
interface ActionTap {
    /** The tap floor's box around the button where taps at its edges reach it, else the button's own box. */
    readonly box: Box;
    /** A tap at each edge's middle of the floor's box around the button lands on the button. */
    readonly reached: boolean;
    /** A tap just outside that box, still inside the button's notice, lands on the button. */
    readonly leaks: boolean;
}

/** The notices' ways out (a Reload) a player sees, on the board and in the sheet, as a tap finds them. */
function measureShownActions(page: Page): Promise<readonly ActionTap[]> {
    return page.evaluate(
        (floor) =>
            [...document.querySelectorAll(".board-notice__action, .notice-sheet__action")]
                .filter(
                    (action) =>
                        getComputedStyle(action).visibility !== "hidden" &&
                        action.closest(".board-notice[data-overflow]") === null &&
                        action.getBoundingClientRect().width > 0,
                )
                .map((action) => {
                    const button = action.getBoundingClientRect();
                    const width = Math.max(button.width, floor);
                    const height = Math.max(button.height, floor);
                    const left = button.left + (button.width - width) / 2;
                    const top = button.top + (button.height - height) / 2;
                    function lands([pointX, pointY]: readonly number[]): boolean {
                        return (
                            document.elementFromPoint(pointX, pointY)?.closest("button") === action
                        );
                    }
                    function edge(offset: number): number[][] {
                        return [
                            [left + width / 2, top + offset],
                            [left + width / 2, top + height - offset],
                            [left + offset, top + height / 2],
                            [left + width - offset, top + height / 2],
                        ];
                    }
                    const reached = edge(1).every(lands);
                    const notice = action.closest(".board-notice")?.getBoundingClientRect();
                    const leaks =
                        notice !== undefined &&
                        edge(-3)
                            .filter(
                                ([pointX, pointY]) =>
                                    pointX > notice.left + 1 &&
                                    pointX < notice.right - 1 &&
                                    pointY > notice.top + 1 &&
                                    pointY < notice.bottom - 1,
                            )
                            .some(lands);
                    const box = reached
                        ? { height, left, top, width }
                        : {
                              height: button.height,
                              left: button.left,
                              top: button.top,
                              width: button.width,
                          };
                    return { box, leaks, reached };
                }),
        MIN_ACTION_SIZE,
    );
}

/**
 * A notice's way out is a button: taps reach it across the tap floor's box around it, which it meets wherever it shows,
 * and never past that box, so a tap elsewhere on its notice does not reload the page.
 */
function checkActionTaps(actions: readonly ActionTap[], report: PageReport): void {
    const small = actions.filter(
        ({ box }) =>
            box.width < MIN_ACTION_SIZE - EPSILON || box.height < MIN_ACTION_SIZE - EPSILON,
    );
    report.expect(
        small.length === 0,
        `notice action(s) under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE}: ${small.map(({ box }) => describeBox(box)).join(", ")}`,
    );
    const unreached = actions.filter((action) => !action.reached);
    report.expect(
        unreached.length === 0,
        `notice action(s) a tap at their ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE} target's edges does not reach: ${unreached.map(({ box }) => describeBox(box)).join(", ")}`,
    );
    const leaking = actions.filter((action) => action.leaks);
    report.expect(
        leaking.length === 0,
        `notice action(s) a tap past their ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE} target still reaches: ${leaking.map(({ box }) => describeBox(box)).join(", ")}`,
    );
}

/**
 * The words of the notices a player sees that are broken across lines, a word being what no space or `\u200b` splits.
 * Japanese runs its words together, so only the connection's own notices, which mark where they may break, are held to it.
 */
function measureBrokenWords(page: Page): Promise<readonly string[]> {
    return page.evaluate(() => {
        const held =
            document.documentElement.lang === "ja"
                ? ':is([data-notice="connection"], [data-notice="reconnected"])'
                : ".board-notice";
        const broken: string[] = [];
        for (const words of document.querySelectorAll(
            `${held}:not([data-overflow]) .board-notice__words`,
        )) {
            const texts = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
            for (let text = texts.nextNode(); text !== null; text = texts.nextNode()) {
                for (const word of (text.textContent ?? "").matchAll(/[^\s\u200B]+/gu)) {
                    const range = document.createRange();
                    range.setStart(text, word.index);
                    range.setEnd(text, word.index + word[0].length);
                    const lines = new Set(
                        Array.from(range.getClientRects(), (rect) => Math.round(rect.top)),
                    );
                    if (lines.size > 1) {
                        broken.push(word[0]);
                    }
                }
            }
        }
        return broken;
    });
}

export async function checkBoard({ board, page, report, viewport }: BoardRun): Promise<void> {
    if (!viewport.supported) {
        return;
    }
    checkNotices(await measureShownNotices(page), board, report);
    const broken = await measureBrokenWords(page);
    report.expect(broken.length === 0, `notice word(s) broken across lines: ${broken.join(", ")}`);
    checkActionTaps(await measureShownActions(page), report);
    const place = await measureClamp(page);
    if (place !== null) {
        checkClamp(place, report);
    }
}
