import { type Locale } from "@ronin/shared/locale";

import { type MessageKey } from "@/learn/i18n";
import howToWinEn from "@/learn/lessons/how-to-win/en.md?raw";
import howToWinJa from "@/learn/lessons/how-to-win/ja.md?raw";
import howToWinRu from "@/learn/lessons/how-to-win/ru.md?raw";

export interface Lesson {
    readonly about: MessageKey;
    readonly id: string;
    readonly source?: Readonly<Record<Locale, string>>;
    readonly title: MessageKey;
}

export interface Course {
    readonly about: MessageKey;
    readonly id: string;
    readonly lessons?: readonly Lesson[];
    readonly title: MessageKey;
}

const BASICS_LESSONS: readonly Lesson[] = [
    {
        about: "lesson.how_to_win.about",
        id: "how-to-win",
        source: { en: howToWinEn, ja: howToWinJa, ru: howToWinRu },
        title: "lesson.how_to_win.title",
    },
    { about: "lesson.yaku.about", id: "yaku", title: "lesson.yaku.title" },
    { about: "lesson.calls.about", id: "calls", title: "lesson.calls.title" },
    { about: "lesson.riichi.about", id: "riichi", title: "lesson.riichi.title" },
    { about: "lesson.furiten.about", id: "furiten", title: "lesson.furiten.title" },
    { about: "lesson.scoring.about", id: "scoring", title: "lesson.scoring.title" },
    { about: "lesson.defense.about", id: "defense", title: "lesson.defense.title" },
];

export const COURSES: readonly Course[] = [
    {
        about: "course.basics.about",
        id: "basics",
        lessons: BASICS_LESSONS,
        title: "course.basics.title",
    },
    { about: "course.more.about", id: "more", title: "course.more.title" },
];
