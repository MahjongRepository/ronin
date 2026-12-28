import { writeFile } from "node:fs/promises";

import {
    BODY_VIEW_WIDTH,
    LYING_BODIES,
    LYING_BODY,
    type LyingBodyShape,
    SIDE_STANDING_BACK_BODY,
    STANDING_BACK_BODIES,
    STANDING_BACK_BODY,
    STANDING_BODY,
    type StandingBackShape,
    standingBackSpan,
} from "../src/entities/tile/lib/tile-body.ts";

const OUTPUT = new URL("../src/assets/tiles/sprites/bodies.svg", import.meta.url);
const MASK_COLOUR = "--ronin-tile-ridge";
const RIM_STRENGTH_ON_TOP = 0.55;
const RIM_STRENGTH_ON_CREST = 0.3;
const RIM_STRENGTH_ON_FRONT = 0.8;
const LYING_RIM_STRENGTH: Readonly<
    Record<LyingBodyShape["material"], { readonly top: number; readonly edge: number }>
> = {
    back: { edge: 0.45, top: 0.65 },
    face: { edge: 0.45, top: 0.9 },
};
const LYING_ROLL_LEAD = 0.03;
const LAYER_JOIN = 0.02;
const LYING_SEAM = 0.04;
const LYING_TOP_SHINE = 0.022;
const LYING_SHINE_FALLOFF = 0.15;

interface Stop {
    readonly at: number;
    readonly colour: string;
    readonly opacity?: number;
}

interface Layer {
    readonly clip?: string;
    readonly gradient: string;
    readonly mask?: string;
}

interface Size {
    readonly height: number;
    readonly width: number;
}

interface LyingPalette {
    readonly crest: string;
    readonly lit: string;
    readonly middle: string;
    readonly rolled: string;
    readonly underLayer: readonly [string, string];
    readonly upperLayer: readonly [string, string];
}

const FACE_UP_PALETTE: LyingPalette = {
    crest: "--ronin-tile-ridge",
    lit: "--ronin-tile-face-light",
    middle: "--ronin-tile-face",
    rolled: "--ronin-tile-face-rim",
    underLayer: ["--ronin-back-side", "--ronin-back-side-low"],
    upperLayer: ["--ronin-tile-lying-side", "--ronin-tile-lying-side-low"],
};

const FACE_DOWN_PALETTE: LyingPalette = {
    crest: "--ronin-back-rim",
    lit: "--ronin-back-light",
    middle: "--ronin-back",
    rolled: "--ronin-back-shade",
    underLayer: ["--ronin-tile-side", "--ronin-tile-side-low"],
    upperLayer: ["--ronin-back-side", "--ronin-back-side-low"],
};

function formatNumber(value: number): string {
    return String(Math.round(value * 10_000) / 10_000);
}

function inViewUnits(share: number): number {
    return share * BODY_VIEW_WIDTH;
}

function sizeOf(across: number, down: number): Size {
    return { height: inViewUnits(down), width: inViewUnits(across) };
}

function renderStop({ at, colour, opacity = 1 }: Stop): string {
    const opacityStyle = opacity === 1 ? "" : ` stop-opacity: ${formatNumber(opacity)};`;
    return `<stop offset="${formatNumber(at)}" style="stop-color: var(${colour});${opacityStyle}"/>`;
}

function renderGradient(id: string, direction: "down" | "across", stops: readonly Stop[]): string {
    const end = direction === "down" ? 'x2="0" y2="1"' : 'x2="1" y2="0"';
    return `<linearGradient id="${id}" x1="0" y1="0" ${end}>${stops.map(renderStop).join("")}</linearGradient>`;
}

function renderLayer({ width, height }: Size, { clip, gradient, mask }: Layer): string {
    const maskAttribute = mask === undefined ? "" : ` mask="url(#${mask})"`;
    const clipAttribute = clip === undefined ? "" : ` clip-path="url(#${clip})"`;
    return `<rect width="${formatNumber(width)}" height="${formatNumber(height)}" fill="url(#${gradient})"${maskAttribute}${clipAttribute}/>`;
}

interface Outline {
    readonly height: number;
    readonly left: number;
    readonly width: number;
}

/** A body's outline with square top corners and its rounded bottom ones, `r` their radius. */
function squareTopPath({ height, width }: Size, r: number): string {
    const [w, h, rr] = [width, height, r].map(formatNumber);
    const [bottomStart, rightStart] = [height - r, width - r].map(formatNumber);
    return `M0 0H${w}V${bottomStart}A${rr} ${rr} 0 0 1 ${rightStart} ${h}H${rr}A${rr} ${rr} 0 0 1 0 ${bottomStart}Z`;
}

/** The region from `top` down to a body's foot, its upper corners rounded by `r` and its lower ones square. */
function roundedTopPath({ height, width }: Size, top: number, r: number): string {
    const [w, h, t, rr] = [width, height, top, r].map(formatNumber);
    const [shoulder, rightStart] = [top + r, width - r].map(formatNumber);
    return `M0 ${h}V${shoulder}A${rr} ${rr} 0 0 1 ${rr} ${t}H${rightStart}A${rr} ${rr} 0 0 1 ${w} ${shoulder}V${h}Z`;
}

function renderOutline({ cornerRadius, id, outline, size, squareTop }: BodySymbol): string {
    const radius = formatNumber(inViewUnits(cornerRadius));
    if (squareTop === true) {
        return `<clipPath id="${id}-outline"><path d="${squareTopPath(size, inViewUnits(cornerRadius))}"/></clipPath>`;
    }
    if (outline === undefined) {
        return `<clipPath id="${id}-outline"><rect width="${formatNumber(size.width)}" height="${formatNumber(size.height)}" rx="${radius}"/></clipPath>`;
    }
    return `<clipPath id="${id}-outline"><rect x="${formatNumber(outline.left)}" width="${formatNumber(outline.width)}" height="${formatNumber(outline.height)}" rx="${radius}"/></clipPath>`;
}

function renderMask(size: Size, id: string, gradient: string): string {
    return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${formatNumber(size.width)}" height="${formatNumber(size.height)}" style="mask-type: alpha">${renderLayer(size, { gradient })}</mask>`;
}

interface BodySymbol {
    readonly clips?: readonly string[];
    readonly cornerRadius: number;
    readonly gradients: readonly string[];
    readonly id: string;
    readonly layers: readonly Layer[];
    readonly masks: readonly (readonly [string, string])[];
    readonly outline?: Outline;
    readonly size: Size;
    readonly squareTop?: boolean;
    readonly clippedByTile?: boolean;
}

function renderSymbol(symbol: BodySymbol): string {
    const { clippedByTile, clips = [], id, size, gradients, masks, layers } = symbol;
    const width = formatNumber(size.width);
    const height = formatNumber(size.height);
    return [
        `<symbol id="${id}" viewBox="0 0 ${width} ${height}" style="overflow: visible">`,
        "<defs>",
        renderOutline(symbol),
        ...clips,
        ...gradients,
        ...masks.map(([mask, gradient]) => renderMask(size, mask, gradient)),
        "</defs>",
        clippedByTile === true ? "<g>" : `<g clip-path="url(#${id}-outline)">`,
        ...layers.map((layer) => renderLayer(size, layer)),
        "</g>",
        "</symbol>",
    ].join("");
}

function strengthStops(points: readonly (readonly [number, number])[]): readonly Stop[] {
    return points.map(([at, opacity]) => ({ at, colour: MASK_COLOUR, opacity }));
}

function rimStops(across: number, litRim: number, shadedRim: number): readonly Stop[] {
    const lit = litRim / across;
    const shaded = shadedRim / across;
    return [
        { at: 0, colour: "--ronin-tile-rim-light", opacity: 0.8 },
        { at: lit * 0.3, colour: "--ronin-tile-rim-light", opacity: 0.45 },
        { at: lit * 0.65, colour: "--ronin-tile-rim-light", opacity: 0.15 },
        { at: lit, colour: "--ronin-tile-rim-light", opacity: 0 },
        { at: 1 - shaded, colour: "--ronin-tile-rim-shade", opacity: 0 },
        { at: 1 - shaded * 0.6, colour: "--ronin-tile-rim-shade", opacity: 0.15 },
        { at: 1 - shaded * 0.3, colour: "--ronin-tile-rim-shade", opacity: 0.45 },
        { at: 1, colour: "--ronin-tile-rim-shade", opacity: 0.9 },
    ];
}

function standingHeightShare(depth: number): number {
    return depth / STANDING_BODY.height;
}

function standingDepthStops(): readonly Stop[] {
    const { backDepth, topFlatEnd, frontStart, footStart } = STANDING_BODY;
    return [
        { at: 0, colour: "--ronin-back-end" },
        { at: standingHeightShare(backDepth), colour: "--ronin-back" },
        { at: standingHeightShare(backDepth), colour: "--ronin-tile-top" },
        { at: standingHeightShare(topFlatEnd), colour: "--ronin-tile-top" },
        { at: standingHeightShare(frontStart - 0.02), colour: "--ronin-tile-front" },
        { at: standingHeightShare(footStart), colour: "--ronin-tile-front-low" },
        { at: 1, colour: "--ronin-tile-front-low" },
    ];
}

function standingCrestStops(): readonly Stop[] {
    const { crestStart, ridge, frontStart } = STANDING_BODY;
    const rise = ridge - crestStart;
    const fall = frontStart - ridge;
    const profile: readonly (readonly [number, number])[] = [
        [crestStart, 0],
        [crestStart + rise * 0.5, 0.3],
        [crestStart + rise * 0.85, 0.7],
        [ridge, 0.8],
        [ridge + fall * 0.2, 0.6],
        [ridge + fall * 0.55, 0.22],
        [frontStart, 0],
    ];
    return profile.map(([depth, opacity]) => ({
        at: standingHeightShare(depth),
        colour: "--ronin-tile-ridge",
        opacity,
    }));
}

function standingCrestEndStops(): readonly Stop[] {
    const { litRim, shadedRim } = STANDING_BODY;
    return strengthStops([
        [0, 0],
        [litRim * 0.5, 0.55],
        [litRim * 1.5, 1],
        [1 - shadedRim * 1.5, 1],
        [1 - shadedRim * 0.5, 0.45],
        [1, 0],
    ]);
}

function standingRimContourStops(): readonly Stop[] {
    const { crestStart, ridge, frontStart } = STANDING_BODY;
    return strengthStops([
        [0, RIM_STRENGTH_ON_TOP],
        [standingHeightShare(crestStart), RIM_STRENGTH_ON_TOP],
        [standingHeightShare(ridge), RIM_STRENGTH_ON_CREST],
        [standingHeightShare(frontStart), RIM_STRENGTH_ON_FRONT],
        [1, RIM_STRENGTH_ON_FRONT],
    ]);
}

function standingFootStops(): readonly Stop[] {
    const start = standingHeightShare(STANDING_BODY.footStart);
    return [
        { at: start, colour: "--ronin-tile-rim-shade", opacity: 0 },
        { at: start + (1 - start) * 0.55, colour: "--ronin-tile-rim-shade", opacity: 0.3 },
        { at: 1, colour: "--ronin-tile-rim-shade", opacity: 0.85 },
    ];
}

function renderStandingBody(): string {
    const id = "body-standing";
    const size = sizeOf(1, STANDING_BODY.height);
    return renderSymbol({
        clippedByTile: true,
        cornerRadius: STANDING_BODY.cornerRadius,
        gradients: [
            renderGradient(`${id}-depth`, "down", standingDepthStops()),
            renderGradient(`${id}-crest`, "down", standingCrestStops()),
            renderGradient(`${id}-crest-ends-fade`, "across", standingCrestEndStops()),
            renderGradient(
                `${id}-rims`,
                "across",
                rimStops(1, STANDING_BODY.litRim, STANDING_BODY.shadedRim),
            ),
            renderGradient(`${id}-rim-contour-fade`, "down", standingRimContourStops()),
            renderGradient(`${id}-foot`, "down", standingFootStops()),
        ],
        id,
        layers: [
            { gradient: `${id}-depth` },
            { gradient: `${id}-crest`, mask: `${id}-crest-ends` },
            { gradient: `${id}-rims`, mask: `${id}-rim-contour` },
            { gradient: `${id}-foot` },
        ],
        masks: [
            [`${id}-crest-ends`, `${id}-crest-ends-fade`],
            [`${id}-rim-contour`, `${id}-rim-contour-fade`],
        ],
        size,
    });
}

/**
 * The shading across a lying tile's top, from its far end: it holds its middle tone from a short shine to a narrow
 * bevel at its near end, so a row laid against it meets the same tone rather than a darker band, and a lying back
 * reads the same ochre as a standing hand's. A joined body, its far end laid against another tile, catches no shine:
 * it starts at the middle tone, so the seam reads as that tile's bevel alone.
 */
function lyingTopStops(shape: LyingBodyShape, palette: LyingPalette): readonly Stop[] {
    const height = shape.top + shape.edge;
    return [
        { at: LYING_SHINE_FALLOFF / height, colour: palette.middle },
        { at: (shape.top - LYING_SEAM) / height, colour: palette.middle },
        { at: shape.top / height, colour: palette.upperLayer[0] },
    ];
}

function lyingDepthStops(shape: LyingBodyShape, palette: LyingPalette): readonly Stop[] {
    const height = shape.top + shape.edge;
    const upperLayer = shape.material === "face" ? 1 - LYING_BODY.backLayer : LYING_BODY.backLayer;
    const rollEnd = shape.top + shape.edge * LYING_BODY.roll;
    const layerEnd = shape.top + shape.edge * upperLayer;
    const farEnd: readonly Stop[] = shape.joined
        ? [{ at: 0, colour: palette.middle }]
        : [
              { at: 0, colour: palette.crest },
              { at: LYING_TOP_SHINE / height, colour: palette.lit },
          ];
    return [
        ...farEnd,
        ...lyingTopStops(shape, palette),
        { at: rollEnd / height, colour: palette.upperLayer[0] },
        { at: layerEnd / height, colour: palette.upperLayer[1] },
        { at: (layerEnd + LAYER_JOIN) / height, colour: palette.underLayer[0] },
        { at: 1, colour: palette.underLayer[1] },
    ];
}

function lyingRimContourStops(shape: LyingBodyShape): readonly Stop[] {
    const height = shape.top + shape.edge;
    const { top, edge } = LYING_RIM_STRENGTH[shape.material];
    return strengthStops([
        [0, top],
        [(shape.top - LYING_ROLL_LEAD) / height, top],
        [(shape.top + shape.edge * LYING_BODY.roll) / height, edge],
        [1, edge],
    ]);
}

function renderLyingBody(id: string, shape: LyingBodyShape): string {
    const palette = shape.material === "face" ? FACE_UP_PALETTE : FACE_DOWN_PALETTE;
    return renderSymbol({
        clippedByTile: shape.material === "face",
        cornerRadius: LYING_BODY.cornerRadius,
        gradients: [
            renderGradient(`${id}-depth`, "down", lyingDepthStops(shape, palette)),
            renderGradient(
                `${id}-rims`,
                "across",
                rimStops(shape.across, LYING_BODY.litRim, LYING_BODY.shadedRim),
            ),
            renderGradient(`${id}-rim-contour-fade`, "down", lyingRimContourStops(shape)),
        ],
        id,
        layers: [
            { gradient: `${id}-depth` },
            { gradient: `${id}-rims`, mask: `${id}-rim-contour` },
        ],
        masks: [[`${id}-rim-contour`, `${id}-rim-contour-fade`]],
        size: sizeOf(shape.across, shape.top + shape.edge),
        squareTop: shape.joined,
    });
}

interface StandingBackPalette {
    readonly crest: string;
    readonly lit: string;
    readonly middle: string;
    readonly rolled: string;
    readonly side: readonly [string, string];
}

const SIDE_FACE_LAYER: StandingBackPalette = {
    crest: "--ronin-tile-ridge",
    lit: "--ronin-tile-ridge",
    middle: "--ronin-tile-face",
    rolled: "--ronin-tile-face-rim",
    side: ["--ronin-tile-front", "--ronin-tile-front-low"],
};

const SIDE_BACK_LAYER: StandingBackPalette = {
    crest: "--ronin-back-rim",
    lit: "--ronin-back",
    middle: "--ronin-back",
    rolled: "--ronin-back-shade",
    side: ["--ronin-back-shade", "--ronin-back-end"],
};

function sideTopStops(shape: StandingBackShape, palette: StandingBackPalette): readonly Stop[] {
    const height = shape.top + shape.edge;
    const rollStart = shape.top - SIDE_STANDING_BACK_BODY.roll;
    return [
        { at: 0, colour: palette.crest },
        { at: LYING_TOP_SHINE / height, colour: palette.lit },
        { at: rollStart / height, colour: palette.middle },
        { at: shape.top / height, colour: palette.rolled },
        { at: shape.top / height, colour: palette.side[0] },
        { at: 1, colour: palette.side[1] },
    ];
}

function uprightCapJoin(): number {
    const { capDepth, capFaceShare } = STANDING_BACK_BODY;
    return capDepth * capFaceShare;
}

function uprightCapStops(shape: StandingBackShape): readonly Stop[] {
    const height = shape.top + shape.edge;
    return [
        { at: 0, colour: "--ronin-tile-ridge" },
        { at: (0.15 * uprightCapJoin()) / height, colour: "--ronin-tile-top" },
        { at: 1, colour: "--ronin-tile-top" },
    ];
}

function uprightBackLayerStops(shape: StandingBackShape): readonly Stop[] {
    const height = shape.top + shape.edge;
    const { capDepth, capRoll } = STANDING_BACK_BODY;
    return [
        { at: uprightCapJoin() / height, colour: "--ronin-back-light" },
        { at: capDepth / height, colour: "--ronin-back-light" },
        { at: (capDepth + capRoll) / height, colour: "--ronin-back-shade" },
        { at: 1, colour: "--ronin-back-shade" },
    ];
}

function uprightCrestStops(shape: StandingBackShape): readonly Stop[] {
    const height = shape.top + shape.edge;
    const { capDepth, capRoll } = STANDING_BACK_BODY;
    const join = uprightCapJoin();
    const profile: readonly (readonly [number, number])[] = [
        [join, 0],
        [join + (capDepth - join) * 0.5, 0.7],
        [capDepth, 0.9],
        [capDepth + capRoll * 0.6, 0],
    ];
    return profile.map(([depth, opacity]) => ({
        at: depth / height,
        colour: "--ronin-back-rim",
        opacity,
    }));
}

function uprightCrestEndStops(): readonly Stop[] {
    const { litRim, shadedRim } = STANDING_BACK_BODY;
    return strengthStops([
        [0, 0],
        [litRim * 2, 0.5],
        [litRim * 4, 1],
        [1 - shadedRim * 2, 1],
        [1 - shadedRim, 0.4],
        [1, 0],
    ]);
}

function standingBackEdgeStops(across: number): readonly Stop[] {
    const { contact, litRim, shadedRim } = STANDING_BACK_BODY;
    const lit = litRim / across;
    const shaded = shadedRim / across;
    return [
        { at: 0, colour: "--ronin-tile-rim-light", opacity: 0.55 },
        { at: lit, colour: "--ronin-tile-rim-light", opacity: 0 },
        { at: 1 - shaded, colour: "--ronin-tile-rim-shade", opacity: 0 },
        { at: 1 - contact / across, colour: "--ronin-tile-rim-shade", opacity: 0.55 },
        { at: 1, colour: "--ronin-tile-rim-shade", opacity: 1 },
    ];
}

function sideBackSplitStops(shape: StandingBackShape): readonly Stop[] {
    const { face, start } = standingBackSpan(shape);
    const ownerOnLeft = shape.backLayerSide === "right";
    const split = (ownerOnLeft ? start + face : shape.across - face) / shape.across;
    const [before, after] = ownerOnLeft ? [0, 1] : [1, 0];
    return strengthStops([
        [0, before],
        [split, before],
        [split, after],
        [1, after],
    ]);
}

function spanRimStops(shape: StandingBackShape): readonly Stop[] {
    const { back, face, start } = standingBackSpan(shape);
    const thickness = face + back;
    const { litRim, shadedRim } = SIDE_STANDING_BACK_BODY;
    return rimStops(thickness, litRim, shadedRim).map(({ at, colour, opacity }) => ({
        at: (start + at * thickness) / shape.across,
        colour,
        opacity,
    }));
}

function renderUprightBackBody(id: string, shape: StandingBackShape): string {
    const size = sizeOf(shape.across, shape.top + shape.edge);
    const backArea = roundedTopPath(
        size,
        inViewUnits(uprightCapJoin()),
        inViewUnits(STANDING_BACK_BODY.backLayerRadius),
    );
    return renderSymbol({
        clips: [`<clipPath id="${id}-back-area"><path d="${backArea}"/></clipPath>`],
        cornerRadius: STANDING_BACK_BODY.cornerRadius,
        gradients: [
            renderGradient(`${id}-cap`, "down", uprightCapStops(shape)),
            renderGradient(`${id}-back`, "down", uprightBackLayerStops(shape)),
            renderGradient(`${id}-crest`, "down", uprightCrestStops(shape)),
            renderGradient(`${id}-crest-ends-fade`, "across", uprightCrestEndStops()),
            renderGradient(`${id}-edges`, "across", standingBackEdgeStops(shape.across)),
        ],
        id,
        layers: [
            { gradient: `${id}-cap` },
            { clip: `${id}-back-area`, gradient: `${id}-back` },
            { clip: `${id}-back-area`, gradient: `${id}-crest`, mask: `${id}-crest-ends` },
            { gradient: `${id}-edges` },
        ],
        masks: [[`${id}-crest-ends`, `${id}-crest-ends-fade`]],
        size,
    });
}

function sideContactStops(shape: StandingBackShape): readonly Stop[] {
    const height = shape.top + shape.edge;
    const { contact, contactStrength } = SIDE_STANDING_BACK_BODY;
    return [
        { at: (shape.top - contact) / height, colour: "--ronin-tile-rim-shade", opacity: 0 },
        { at: shape.top / height, colour: "--ronin-tile-rim-shade", opacity: contactStrength },
    ];
}

function renderSideBackBody(id: string, shape: StandingBackShape): string {
    const { back, face, start } = standingBackSpan(shape);
    const painted = shape.end === "shown" ? shape.top + shape.edge : shape.top;
    return renderSymbol({
        cornerRadius: SIDE_STANDING_BACK_BODY.cornerRadius,
        gradients: [
            renderGradient(`${id}-face`, "down", sideTopStops(shape, SIDE_FACE_LAYER)),
            renderGradient(`${id}-back`, "down", sideTopStops(shape, SIDE_BACK_LAYER)),
            renderGradient(`${id}-split-fade`, "across", sideBackSplitStops(shape)),
            renderGradient(`${id}-rims`, "across", spanRimStops(shape)),
            renderGradient(`${id}-contact`, "down", sideContactStops(shape)),
        ],
        id,
        layers: [
            { gradient: `${id}-face` },
            { gradient: `${id}-back`, mask: `${id}-split` },
            { gradient: `${id}-rims` },
            ...(shape.end === "covered" ? [{ gradient: `${id}-contact` }] : []),
        ],
        masks: [[`${id}-split`, `${id}-split-fade`]],
        outline: {
            height: inViewUnits(painted),
            left: inViewUnits(start),
            width: inViewUnits(face + back),
        },
        size: sizeOf(shape.across, shape.top + shape.edge),
    });
}

function renderStandingBackBody(id: string, shape: StandingBackShape): string {
    return shape.backLayerSide === "bottom"
        ? renderUprightBackBody(id, shape)
        : renderSideBackBody(id, shape);
}

async function main(): Promise<void> {
    const sprite = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true">',
        renderStandingBody(),
        ...Object.entries(LYING_BODIES).map(([id, shape]) => renderLyingBody(id, shape)),
        ...Object.entries(STANDING_BACK_BODIES).map(([id, shape]) =>
            renderStandingBackBody(id, shape),
        ),
        "</svg>",
        "",
    ].join("\n");
    await writeFile(OUTPUT, sprite);
    console.log(`Bodies: ${Buffer.byteLength(sprite)} bytes`);
}

main().catch((error: unknown) => {
    console.error("Body sprite generation failed:", error);
    process.exit(1);
});
