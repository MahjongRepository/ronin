import { type MessageKey } from "@/shared/i18n";
import { type ShortcutKeys } from "@/shared/lib";

import { type ReplayKeyCommand } from "./replay-page-screen";

/** A key's names: in a tip or a hint, its symbol or the message naming it; for assistive technology, `aria`. */
export interface ReplayKeyNames {
    readonly shown: string | { readonly message: MessageKey };
    /** Its `aria-keyshortcuts` value. */
    readonly aria: string;
}

/** The key that runs a replay command: matched by its `key`, else its `code`, and its names. */
export interface ReplayKey extends ReplayKeyNames {
    /** The event's `key`, or for a letter its `code`, so a layout that types other letters keeps it. */
    readonly key: string;
}

/** Each replay command's key: the page's one table of them, which the controls' tips and the tools' hints name. */
export const REPLAY_KEYS: Readonly<Record<ReplayKeyCommand, ReplayKey>> = {
    analyze: { aria: "A", key: "KeyA", shown: "A" },
    first: { aria: "Home", key: "Home", shown: "Home" },
    hands: { aria: "H", key: "KeyH", shown: "H" },
    last: { aria: "End", key: "End", shown: "End" },
    next: { aria: "ArrowRight", key: "ArrowRight", shown: "→" },
    nextRound: { aria: "PageDown", key: "PageDown", shown: "PgDn" },
    nextTurn: { aria: "ArrowDown", key: "ArrowDown", shown: "↓" },
    play: { aria: "Space", key: "Space", shown: { message: "replay.key.space" } },
    prev: { aria: "ArrowLeft", key: "ArrowLeft", shown: "←" },
    prevRound: { aria: "PageUp", key: "PageUp", shown: "PgUp" },
    prevTurn: { aria: "ArrowUp", key: "ArrowUp", shown: "↑" },
    view: { aria: "V", key: "KeyV", shown: "V" },
};

/** The hand's copy: C by its `code` with the convention's modifier, ⌘ or Ctrl, named in each convention. */
export const REPLAY_COPY_KEY = {
    code: "KeyC",
    names: {
        apple: { aria: "Meta+C", shown: "⌘C" },
        other: { aria: "Control+C", shown: "Ctrl+C" },
    },
} as const satisfies {
    readonly code: string;
    readonly names: Readonly<Record<ShortcutKeys, ReplayKeyNames>>;
};

function isReplayKeyCommand(name: string): name is ReplayKeyCommand {
    return Object.hasOwn(REPLAY_KEYS, name);
}

const COMMANDS_BY_KEY: ReadonlyMap<string, ReplayKeyCommand> = new Map(
    Object.entries(REPLAY_KEYS).flatMap(([command, { key }]) =>
        isReplayKeyCommand(command) ? [[key, command] as const] : [],
    ),
);

/** The replay command a key runs, by its `key`, else its `code`; null for a key that runs none. */
export function replayKeyCommand(event: {
    readonly key: string;
    readonly code: string;
}): ReplayKeyCommand | null {
    return COMMANDS_BY_KEY.get(event.key) ?? COMMANDS_BY_KEY.get(event.code) ?? null;
}
