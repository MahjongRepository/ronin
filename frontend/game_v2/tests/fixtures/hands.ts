import { tileType } from "@/shared/protocol";

export function handTiles(notation: string): number[] {
    const tileIds: number[] = [];
    for (const [group] of notation.matchAll(/\d+[mpsz]/gu)) {
        const firstKind = "mpsz".indexOf(group.slice(-1)) * 9;
        for (const rank of group.slice(0, -1)) {
            const kind = firstKind + Number(rank) - 1;
            const copy = tileIds.filter((tileId) => tileType(tileId) === kind).length;
            tileIds.push(kind * 4 + copy);
        }
    }
    return tileIds;
}

export function handKinds(notation: string): number[] {
    return handTiles(notation).map((tileId) => tileType(tileId));
}
