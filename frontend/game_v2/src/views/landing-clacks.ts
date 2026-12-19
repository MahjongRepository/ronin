import { CHARACTER_IDS, type CharacterName, characterName } from "@ronin/shared/characters";

import { type GameSound, type PreviewOutcome, type SoundCue } from "@/entities/client";
import { discardLanding, drawTickWait, landingWait } from "@/entities/table";
import { type CancelTimer, type Clock } from "@/shared/clock";

/** Tile sounds due closer together than this sound as one: a burst of moves handled at once clacks once, not stacked. */
export const TILE_SOUND_MERGE_MS = 80;

const TILE_CUES: ReadonlySet<SoundCue> = new Set(["discard", "draw"]);
/** How long each character's yakuman announcement waits after its winning voice. */
const YAKUMAN_VOICE_DELAY_MS: Readonly<Record<CharacterName, number>> = {
    hiroshi: 520,
    yuki: 440,
};
const YAKUMAN_DELAY_MS: ReadonlyMap<SoundCue, number> = new Map(
    CHARACTER_IDS.map((id) => {
        const name = characterName(id);
        return [`${name}.yakuman`, YAKUMAN_VOICE_DELAY_MS[name]] as const;
    }),
);

function near(at: number, other: number): boolean {
    return Math.abs(at - other) < TILE_SOUND_MERGE_MS;
}

interface PendingCues {
    readonly cancel: CancelTimer;
    readonly dueAt: number;
    readonly lead: SoundCue;
    readonly cues: Set<SoundCue>;
}

export type DiscardLanding =
    | { readonly kind: "motionless" }
    | { readonly kind: "flight" }
    | { readonly kind: "adopted"; readonly sentAt: number }
    | { readonly kind: "replaced" };

export function discardLandingOf(
    motion: boolean,
    outcome: PreviewOutcome = "none",
    sentAt: number | null = null,
): DiscardLanding {
    if (!motion) {
        return { kind: "motionless" };
    }
    if (outcome === "replaced") {
        return { kind: "replaced" };
    }
    return outcome === "adopted" && sentAt !== null
        ? { kind: "adopted", sentAt }
        : { kind: "flight" };
}

function clackAnchor(landing: DiscardLanding, now: number): number | null {
    if (landing.kind === "adopted") {
        return discardLanding(landing.sentAt);
    }
    if (landing.kind === "replaced") {
        return null;
    }
    return landing.kind === "flight" ? discardLanding(now) : now;
}

export class LandingClacks {
    private readonly clock: Clock;
    private readonly sound: GameSound;
    private pending: readonly PendingCues[] = [];
    private clackAt: number | null = null;
    private readonly heardAt = new Map<SoundCue, number>();

    constructor(clock: Clock, sound: GameSound) {
        this.clock = clock;
        this.sound = sound;
    }

    /** Play a step's cues, its draw's tick as its tile shows: the draw hold after the latest landing. */
    play(cues: readonly SoundCue[], landing: DiscardLanding): void {
        for (const cue of cues) {
            const delay = YAKUMAN_DELAY_MS.get(cue);
            const landingClack = this.pending.findLast((pending) => pending.lead === "discard");
            if (delay !== undefined) {
                this.playAfter(delay, cue);
            } else if (cue === "discard") {
                this.clack(landing);
            } else if (cue === "draw") {
                this.drawAfterClack();
            } else if (cue === "decision" && landingClack !== undefined) {
                landingClack.cues.add(cue);
            } else {
                this.sound.play(cue);
            }
        }
    }

    playVolumeSample(): void {
        this.hear(new Set(["discard"]));
    }

    cancelDecision(): void {
        for (const pending of this.pending) {
            pending.cues.delete("decision");
        }
    }

    /** A replay's step on: the clacks still landing sound now, and a tick still waiting from before the step is dropped. */
    landNow(): void {
        const landings = this.pending.filter((pending) => pending.lead === "discard");
        const clackAt = landings.length === 0 ? this.clackAt : this.clock.now();
        this.cancel();
        this.clackAt = clackAt;
        const cues = new Set<SoundCue>();
        for (const landing of landings) {
            for (const cue of landing.cues) {
                cues.add(cue);
            }
        }
        this.hear(cues);
    }

    cancel(): void {
        for (const pending of this.pending) {
            pending.cancel();
        }
        this.pending = [];
        this.clackAt = null;
    }

    private clack(landing: DiscardLanding): void {
        const now = this.clock.now();
        this.clackAt = clackAnchor(landing, now);
        this.playAfter(landingWait(this.clackAt ?? now, now), "discard");
    }

    private drawAfterClack(): void {
        this.playAfter(drawTickWait(this.clackAt, this.clock.now()), "draw");
    }

    private playAfter(waitMs: number, cue: SoundCue): void {
        const dueAt = this.clock.now() + Math.max(0, waitMs);
        if (this.pending.some((pending) => pending.lead === cue && near(pending.dueAt, dueAt))) {
            return;
        }
        if (waitMs > 0) {
            this.playLater(waitMs, dueAt, cue);
        } else {
            this.hear(new Set([cue]));
        }
    }

    private hear(cues: ReadonlySet<SoundCue>): void {
        const now = this.clock.now();
        for (const cue of cues) {
            if (this.claimSound(cue, now)) {
                this.sound.play(cue);
            }
        }
    }

    /** Claim the cue's turn to sound at `now`; refused to a tile sound already heard within the merge window. */
    private claimSound(cue: SoundCue, now: number): boolean {
        if (!TILE_CUES.has(cue)) {
            return true;
        }
        const heardAt = this.heardAt.get(cue);
        if (heardAt !== undefined && near(heardAt, now)) {
            return false;
        }
        this.heardAt.set(cue, now);
        return true;
    }

    private playLater(delayMs: number, dueAt: number, cue: SoundCue): void {
        const cues = new Set([cue]);
        const pending: PendingCues = {
            cancel: this.clock.setTimer(delayMs, () => {
                this.pending = this.pending.filter((other) => other !== pending);
                this.hear(cues);
            }),
            cues,
            dueAt,
            lead: cue,
        };
        this.pending = [...this.pending, pending];
    }
}
