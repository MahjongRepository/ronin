import { COURSES, type Course, type Lesson } from "@/learn/courses";
import { type LessonState, createLessonState } from "@/learn/lesson-state";

export type EntryStatus = "done" | "open" | "upcoming";

export interface PlayedLesson {
    readonly lesson: Lesson;
    readonly state: LessonState;
}

export interface LearnState {
    completed: readonly string[];
    readonly course: Course | null;
    readonly played: PlayedLesson | null;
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
    return lesson?.steps === undefined
        ? null
        : { lesson, state: createLessonState(lesson.steps, search) };
}

export function isOpen({ isDraft = false, steps }: Lesson): boolean {
    return steps !== undefined && !isDraft;
}

export function lessonStatus(lesson: Lesson, completed: readonly string[]): EntryStatus {
    if (completed.includes(lesson.id)) {
        return "done";
    }
    return isOpen(lesson) ? "open" : "upcoming";
}

export function courseTally({ lessons = [] }: Course, completed: readonly string[]): CourseTally {
    const open = lessons.filter(isOpen);
    return { done: open.filter(({ id }) => completed.includes(id)).length, open: open.length };
}
