import { tile136toString } from "@/entities/tile";

export function wallCode(wall: readonly number[], hasAkadora: boolean): string {
    return wall.map((tileId) => tile136toString(tileId, hasAkadora)).join("");
}
