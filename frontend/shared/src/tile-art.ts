export const FACE_ART_VIEW = { height: 400, width: 300 } as const;

export type FaceSuit = "m" | "p" | "s" | "z";

const FACE_ART_SUIT_SCALE = {
    m: { inkCentreY: 189.5, scale: 1.04 },
    p: { inkCentreY: 200, scale: 1 },
    s: { inkCentreY: 200, scale: 1 },
    z: { inkCentreY: 200, scale: 1 },
} as const satisfies Record<FaceSuit, { inkCentreY: number; scale: number }>;

export interface FaceBox {
    readonly height: number;
    readonly left: number;
    readonly top: number;
    readonly width: number;
}

export function faceArtViewBox(suit: FaceSuit): FaceBox {
    const { inkCentreY, scale } = FACE_ART_SUIT_SCALE[suit];
    const width = FACE_ART_VIEW.width / scale;
    const height = FACE_ART_VIEW.height / scale;
    return { height, left: (FACE_ART_VIEW.width - width) / 2, top: inkCentreY - height / 2, width };
}

const FLAT_FACE_MARGIN_SHARE = 0.125;

/** A flat tile's card in its suit's art frame: the art box with an even margin on every side. */
export function flatCardBox(suit: FaceSuit): FaceBox {
    const view = faceArtViewBox(suit);
    const marginAcross = view.width * FLAT_FACE_MARGIN_SHARE;
    const marginDown = view.height * FLAT_FACE_MARGIN_SHARE;
    return {
        height: view.height + 2 * marginDown,
        left: view.left - marginAcross,
        top: view.top - marginDown,
        width: view.width + 2 * marginAcross,
    };
}
