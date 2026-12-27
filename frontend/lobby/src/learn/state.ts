import { COURSES, type Course, type Lesson } from "@/learn/courses";

export type EntryStatus = "done" | "open" | "upcoming";

export interface LearnState {
    completed: readonly string[];
    readonly course: Course | null;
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

export function lessonStatus(lesson: Lesson, completed: readonly string[]): EntryStatus {
    if (completed.includes(lesson.id)) {
        return "done";
    }
    return lesson.steps === undefined ? "upcoming" : "open";
}

export function courseTally({ lessons = [] }: Course, completed: readonly string[]): CourseTally {
    const open = lessons.filter(({ steps }) => steps !== undefined);
    return { done: open.filter(({ id }) => completed.includes(id)).length, open: open.length };
}
