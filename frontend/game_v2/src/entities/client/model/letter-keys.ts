import { type HandTile } from "@/entities/tile";

import { type ActionKind, type DecisionAction } from "./decision-controls";
import { type PlayCommand } from "./play-ui";
import { type PlaySwitch } from "./types";

/**
 * The letter layout's keys for the hand's row, by place from its left: the top letter row and its brackets, one
 * straight line as the row is, so a slot is found without looking. Every key is a physical one (`KeyboardEvent.code`),
 * the same on any keyboard language.
 */
export const TILE_SLOT_CODES = [
    "KeyQ",
    "KeyW",
    "KeyE",
    "KeyR",
    "KeyT",
    "KeyY",
    "KeyU",
    "KeyI",
    "KeyO",
    "KeyP",
    "BracketLeft",
    "BracketRight",
    "Backslash",
] as const;

/** The drawn tile's key on a turn, and the pass's on a call. */
export const DRAW_OR_PASS_CODE = "KeyJ";
export const BACK_CODE = "KeyL";
export const SEND_CODE = "Space";

const ACTION_CODES: Readonly<Record<ActionKind, string | null>> = {
    back: null,
    chi: "KeyD",
    kan: "KeyA",
    kyuushu: "KeyB",
    nuki: "KeyK",
    pass: DRAW_OR_PASS_CODE,
    pon: "KeyS",
    riichi: "KeyF",
    ron: "KeyG",
    tsumo: "KeyG",
};

/** The switches' keys, held with Shift so a stray press never changes how the rest of the hand plays. */
export const SWITCH_CODES: Readonly<Record<PlaySwitch | "auto_sort", string>> = {
    auto_discard: "KeyV",
    auto_sort: "KeyZ",
    auto_win: "KeyX",
    no_calls: "KeyC",
};

const LAYOUT_CODES: ReadonlySet<string> = new Set([
    ...TILE_SLOT_CODES,
    ...Object.values(ACTION_CODES).flatMap((code) => (code === null ? [] : [code])),
]);

/** Whether a key is one the letter layout picks with, mapped now or not. */
export function isLayoutCode(code: string): boolean {
    return LAYOUT_CODES.has(code);
}

const CAP_LABELS: Readonly<Record<string, string>> = {
    Backslash: "\\",
    BracketLeft: "[",
    BracketRight: "]",
    Space: "Space",
};

/** A physical key as its cap shows it on a US keyboard, whose letters every Russian and Japanese keyboard prints too. */
export function keyCapLabel(code: string): string {
    return CAP_LABELS[code] ?? code.replace(/^Key/u, "");
}

/**
 * What a key of the letter layout does now: pick a tile of the hand for Space to play, pick a decision's control for
 * Space to send, or open a choice at once (a call's tiles, riichi's discard), which Escape takes back.
 */
export type LetterKey =
    | { readonly kind: "tile"; readonly tileId: number }
    | { readonly kind: "pick"; readonly command: PlayCommand }
    | { readonly kind: "open"; readonly command: PlayCommand };

function actionKey({ command }: DecisionAction): LetterKey {
    return command.kind === "pick_meld" || command.kind === "toggle_riichi_pick"
        ? { command, kind: "open" }
        : { command, kind: "pick" };
}

/** A call's choice of tiles: its options by the tile row's keys, in the order they show. */
function choiceKeys(actions: readonly DecisionAction[]): Map<string, LetterKey> {
    const options = actions.filter((action) => action.kind !== "back");
    return new Map(
        options.flatMap((action, index) => {
            const code = TILE_SLOT_CODES[index];
            return code === undefined ? [] : [[code, actionKey(action)] as const];
        }),
    );
}

function tileId(tile: HandTile | undefined): number | null {
    return tile?.state === undefined ? null : tile.tileId;
}

/** The hand's slots by their keys as the row shows them, a held-back tile keeping its key, and the draw on J. */
function tileKeys(hand: readonly HandTile[], drawn: HandTile | undefined): Map<string, LetterKey> {
    const slots = TILE_SLOT_CODES.flatMap((code, index) => {
        const id = tileId(hand[index]);
        return id === null ? [] : [[code, { kind: "tile", tileId: id }] as const];
    });
    const drawnId = tileId(drawn);
    const draw =
        drawnId === null ? [] : [[DRAW_OR_PASS_CODE, { kind: "tile", tileId: drawnId }] as const];
    return new Map<string, LetterKey>([...slots, ...draw]);
}

/**
 * The letter layout's keys over the board as it shows: a call's choice of tiles takes the tile row's keys for its
 * options alone; otherwise each control takes its letter, and the hand its slots unless a call is open (the pass then
 * holds J, and a tile picked off the turn would answer nothing).
 */
export function letterKeys(
    hand: { readonly tiles: readonly HandTile[]; readonly drawn: HandTile | undefined } | null,
    actions: readonly DecisionAction[],
): ReadonlyMap<string, LetterKey> {
    if (actions.some((action) => action.kind === "back")) {
        return choiceKeys(actions);
    }
    const controls = actions.flatMap((action) => {
        const code = ACTION_CODES[action.kind];
        return code === null ? [] : [[code, actionKey(action)] as const];
    });
    const calling = actions.some((action) => action.kind === "pass");
    const tiles = hand === null || calling ? [] : tileKeys(hand.tiles, hand.drawn);
    return new Map<string, LetterKey>([...tiles, ...controls]);
}

interface RowPick {
    readonly isPicked: (key: LetterKey) => boolean;
    readonly plays: (key: LetterKey) => boolean;
}

export type RowStep = "left" | "right";

export function neighbourPick(
    keys: ReadonlyMap<string, LetterKey>,
    { isPicked, plays }: RowPick,
    step: RowStep,
): LetterKey | null {
    const slots = TILE_SLOT_CODES.flatMap((code) => keys.get(code) ?? []);
    const draw = keys.get(DRAW_OR_PASS_CODE);
    const row = draw?.kind === "tile" ? [...slots, draw] : slots;
    const picked = row.findIndex(isPicked);
    const places = row.map((key, place) => ({ key, place }));
    const playable = places.filter(({ key }) => plays(key));
    const stops = playable.length > 0 ? playable : places;
    const next =
        step === "right"
            ? (stops.find(({ place }) => place > picked) ?? stops.at(0))
            : (stops.findLast(({ place }) => place < picked) ?? stops.at(-1));
    return next?.key ?? null;
}

/** The key each tile and control shows on its cap. */
export function keyCaps(keys: ReadonlyMap<string, LetterKey>): {
    readonly tiles: ReadonlyMap<number, string>;
    readonly commands: ReadonlyMap<string, string>;
} {
    const entries = [...keys];
    return {
        commands: new Map(
            entries.flatMap(([code, key]) =>
                key.kind === "tile" ? [] : [[JSON.stringify(key.command), code] as const],
            ),
        ),
        tiles: new Map(
            entries.flatMap(([code, key]) =>
                key.kind === "tile" ? [[key.tileId, code] as const] : [],
            ),
        ),
    };
}

const WIN_KINDS: ReadonlySet<ActionKind> = new Set(["ron", "tsumo"]);

/**
 * What a Space with nothing picked picks: the drawn tile on a turn, or the pass on a call, so tsumogiri and a pass are
 * Space twice; nothing while a win is offered, which a quick double Space must never throw away.
 */
export function spacePick(
    keys: ReadonlyMap<string, LetterKey>,
    actions: readonly DecisionAction[],
): LetterKey | null {
    if (actions.some((action) => WIN_KINDS.has(action.kind))) {
        return null;
    }
    return keys.get(DRAW_OR_PASS_CODE) ?? null;
}
