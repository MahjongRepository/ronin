const SHINE_ANIMATIONS: ReadonlySet<string> = new Set(["tile-shine-travel", "tile-shine-glow"]);

function isShine(animation: Animation): boolean {
    return "animationName" in animation && SHINE_ANIMATIONS.has(String(animation.animationName));
}

/**
 * Starts a dora shine that just began at the document timeline's origin, both its travel and its glow, so every shine
 * on the board passes at once: a tile that became dora, came into view or was shown again joins the others mid-cycle
 * instead of starting a phase of its own. The board listens for it once, for all its tiles.
 */
export function alignShine(event: AnimationEvent): void {
    if (event.animationName !== "tile-shine-travel" || !(event.target instanceof Element)) {
        return;
    }
    for (const animation of event.target.getAnimations()) {
        if (isShine(animation)) {
            animation.startTime = 0;
        }
    }
}
