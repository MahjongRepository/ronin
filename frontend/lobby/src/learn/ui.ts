import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing, render } from "lit-html";

import { chevronIcon } from "@/chevron";
import { COURSES, type Course, type Lesson } from "@/learn/courses";
import { t } from "@/learn/i18n";
import {
    type EntryStatus,
    LEARN_PATH,
    type LearnState,
    coursePath,
    courseTally,
    lessonPath,
    lessonStatus,
} from "@/learn/state";

interface Entry {
    readonly about: string;
    readonly note?: string;
    readonly path: string | null;
    readonly status: EntryStatus | null;
    readonly title: string;
}

function lockIcon(): TemplateResult {
    return html`<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3.5 7.25h9v6h-9zM5.25 7.25v-2a2.75 2.75 0 0 1 5.5 0v2" />
    </svg>`;
}

function checkIcon(): TemplateResult {
    return html`<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 8.5l3.25 3.25L13 5" />
    </svg>`;
}

function statusTemplate(status: EntryStatus): TemplateResult {
    return status === "upcoming"
        ? html`<span class="learn-entry-status">${lockIcon()}${t("learn.coming_soon")}</span>`
        : html`<span class="learn-entry-status">${checkIcon()}${t("learn.done")}</span>`;
}

function entryBody({ about, note, path, status, title }: Entry): TemplateResult {
    return html`<span class="learn-entry-text">
            <span class="learn-entry-title">${title}</span>
            ${status === null ? nothing : statusTemplate(status)}
            <span class="learn-entry-about">${about}</span>
            ${note === undefined ? nothing : html`<span class="learn-entry-note">${note}</span>`}
        </span>
        ${path === null ? nothing : chevronIcon()}`;
}

function entryTemplate(entry: Entry): TemplateResult {
    return html`<li class="learn-entry" data-status=${entry.status ?? nothing}>
        ${
            entry.path === null
                ? html`<div class="learn-entry-card">${entryBody(entry)}</div>`
                : html`<a class="learn-entry-card" href=${entry.path}>${entryBody(entry)}</a>`
        }
    </li>`;
}

function courseEntry(course: Course, completed: readonly string[]): Entry {
    const { done, open } = courseTally(course, completed);
    const isOpen = course.lessons !== undefined;
    return {
        about: t(course.about),
        note:
            open === 0
                ? undefined
                : t("learn.lessons_done", { done: formatNumber(done), open: formatNumber(open) }),
        path: isOpen ? coursePath(course) : null,
        status: isOpen ? null : "upcoming",
        title: t(course.title),
    };
}

function lessonEntry(course: Course, lesson: Lesson, completed: readonly string[]): Entry {
    return {
        about: t(lesson.about),
        path: lesson.steps === undefined ? null : lessonPath(course, lesson),
        status: lessonStatus(lesson, completed),
        title: t(lesson.title),
    };
}

function hubTemplate(completed: readonly string[]): TemplateResult {
    return html`<section class="lobby-section learn-page">
        <h1>${t("learn.title")}</h1>
        <p class="learn-intro">${t("learn.intro")}</p>
        <ul class="learn-entries">
            ${COURSES.map((course) => entryTemplate(courseEntry(course, completed)))}
        </ul>
    </section>`;
}

function courseTemplate(course: Course, completed: readonly string[]): TemplateResult {
    return html`<section class="lobby-section learn-page">
        <a class="learn-back" href=${LEARN_PATH}>${t("learn.back")}</a>
        <h1>${t(course.title)}</h1>
        <p class="learn-intro">${t(course.about)}</p>
        <ol class="learn-entries learn-entries--numbered">
            ${course.lessons?.map((lesson) => entryTemplate(lessonEntry(course, lesson, completed)))}
        </ol>
    </section>`;
}

export function renderLearn(host: HTMLElement, { completed, course }: LearnState): void {
    document.title = t("page.title.with_page", { page: t(course?.title ?? "learn.title") });
    render(course === null ? hubTemplate(completed) : courseTemplate(course, completed), host);
}
