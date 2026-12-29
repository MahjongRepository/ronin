import { pageLocale } from "@ronin/shared/locale";

import { type Session } from "@/app/session";
import { COURSES, type Course, type Lesson } from "@/learn/courses";
import { parseLesson } from "@/learn/lesson-markdown";
import {
    type LessonContent,
    type LessonState,
    createLessonState,
    firstOpenQuestion,
} from "@/learn/lesson-state";

export type EntryStatus = "done" | "open" | "upcoming";
export type LessonOutcome = "finished" | "unfinished" | "unknown";

export interface PlayedLesson {
    readonly content: LessonContent;
    readonly lesson: Lesson;
    readonly state: LessonState;
}

export interface LearnState {
    completed: readonly string[];
    readonly course: Course | null;
    doneBefore: readonly string[];
    hasNewAchievements: boolean;
    readonly played: PlayedLesson | null;
    save: "failed" | "running" | null;
    session: Session | null;
    sync: "failed" | "running" | "settled";
}

export interface CourseTally {
    readonly done: number;
    readonly open: number;
}

export const LEARN_PATH = "/learn";

export function coursePath(course: Course): string {
    return `${LEARN_PATH}/${course.id}`;
}

export function lessonPath(course: Course, lesson: Lesson): string {
    return `${coursePath(course)}/${lesson.id}`;
}

export function openCourse(id: string | undefined): Course | null {
    return COURSES.find((course) => course.id === id && course.lessons !== undefined) ?? null;
}

export function openLesson(
    course: Course | null,
    id: string | undefined,
    search: string,
): PlayedLesson | null {
    const lesson = course?.lessons?.find((candidate) => candidate.id === id);
    if (lesson?.source === undefined) {
        return null;
    }
    const content = parseLesson(lesson.source[pageLocale()]);
    return { content, lesson, state: createLessonState(content, search) };
}

export function isOpen({ source }: Lesson): boolean {
    return source !== undefined;
}

export function nextLesson({ lessons = [] }: Course, lesson: Lesson): Lesson | null {
    const following = lessons.slice(lessons.indexOf(lesson) + 1);
    return following.find(isOpen) ?? null;
}

export function endsCourse(course: Course, lesson: Lesson, completed: readonly string[]): boolean {
    const others = (course.lessons ?? []).filter((other) => isOpen(other) && other !== lesson);
    return nextLesson(course, lesson) === null && others.every(({ id }) => completed.includes(id));
}

export function lessonStatus(lesson: Lesson, completed: readonly string[]): EntryStatus {
    if (completed.includes(lesson.id)) {
        return "done";
    }
    return isOpen(lesson) ? "open" : "upcoming";
}

export function shownAsDone({ completed, doneBefore, sync }: LearnState): readonly string[] {
    return sync === "settled" ? completed : doneBefore;
}

export function courseTally({ lessons = [] }: Course, completed: readonly string[]): CourseTally {
    const open = lessons.filter(isOpen);
    return { done: open.filter(({ id }) => completed.includes(id)).length, open: open.length };
}

export function lessonOutcome(
    { completed, sync }: LearnState,
    { lesson, state }: PlayedLesson,
): LessonOutcome {
    if (sync === "running") {
        return "unknown";
    }
    return firstOpenQuestion(state) === null || completed.includes(lesson.id)
        ? "finished"
        : "unfinished";
}
