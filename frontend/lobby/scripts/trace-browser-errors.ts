import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { SourceMap, type SourceMapPayload } from "node:module";
import { join, posix, resolve } from "node:path";
import { promisify } from "node:util";

interface BrowserError {
    readonly app: string;
    readonly code: string;
    readonly error: string;
    readonly page: string;
    readonly release: string;
    readonly stack: string;
    readonly time: string;
    readonly user_agent: string;
}

interface RepeatedError {
    readonly first: BrowserError;
    readonly last: BrowserError;
    readonly count: number;
}

const REPOSITORY = resolve(import.meta.dirname, "../../..");
const MAPS = join(REPOSITORY, "var/source-maps");
const APPS = ["lobby", "game_v2"] as const;
const BUILT_SCRIPTS = "dist/assets";
const RELEASE = /^\d+\.\d+\.\d+$/;
const PLACE = /(?:https?:\/\/[^\s()]*\/)?(?<script>[\w-]+\.js):(?<line>\d+):(?<column>\d+)/g;
const CONTROL_CHARACTERS = /[^\P{Cc}\n]/gu;
const DEPENDENCIES = "/node_modules/";

const run = promisify(execFile);

function readBrowserError(line: string): BrowserError | null {
    if (!line.includes('"msg":"browser error"')) {
        return null;
    }
    try {
        return JSON.parse(line.slice(line.indexOf("{"))) as BrowserError;
    } catch {
        console.error(`Not read: ${line.slice(0, 200)}`);
        return null;
    }
}

function groupRepeated(errors: readonly BrowserError[]): readonly RepeatedError[] {
    const groups = new Map<string, RepeatedError>();
    for (const error of errors) {
        const key = JSON.stringify([
            error.release,
            error.app,
            error.code,
            error.error,
            error.stack,
        ]);
        const known = groups.get(key);
        groups.set(key, {
            count: (known?.count ?? 0) + 1,
            first: known?.first ?? error,
            last: error,
        });
    }
    return [...groups.values()];
}

async function buildMaps(release: string, source: string): Promise<void> {
    const archive = join(source, "frontend.tar");
    await run("git", ["archive", `--output=${archive}`, `refs/tags/${release}`, "frontend"], {
        cwd: REPOSITORY,
    });
    await run("tar", ["-xf", archive, "-C", source]);
    const maps = join(source, "maps");
    await mkdir(maps);
    await Promise.all(
        APPS.map(async (app) => {
            const cwd = join(source, "frontend", app);
            await run("npm", ["ci", "--no-audit", "--no-fund"], { cwd });
            await run("npm", ["run", "build", "--", "--sourcemap", "hidden"], {
                cwd,
                env: { ...process.env, NODE_ENV: "production" },
            });
            await cp(join(cwd, BUILT_SCRIPTS), join(maps, app), {
                filter: (path) => !/\.\w+$/.test(path) || path.endsWith(".js.map"),
                recursive: true,
            });
        }),
    );
    await rename(maps, join(MAPS, release));
}

async function hasTag(release: string): Promise<boolean> {
    const { stdout } = await run("git", ["tag", "--list", release], { cwd: REPOSITORY });
    return stdout.trim() === release;
}

async function prepareMaps(release: string): Promise<boolean> {
    if (existsSync(join(MAPS, release))) {
        return true;
    }
    if (!RELEASE.test(release) || !(await hasTag(release))) {
        console.error(`No release ${release} in this checkout, its stacks stay as logged`);
        return false;
    }
    console.error(`Building the source maps of ${release}, once per release...`);
    await mkdir(MAPS, { recursive: true });
    const source = await mkdtemp(join(MAPS, ".build-"));
    try {
        await buildMaps(release, source);
    } finally {
        await rm(source, { force: true, recursive: true });
    }
    return true;
}

interface ScriptMap {
    readonly folder: string;
    readonly map: SourceMap;
}

async function readMap(release: string, script: string): Promise<ScriptMap | null> {
    const app = APPS.find((name) => existsSync(join(MAPS, release, name, `${script}.map`)));
    if (app === undefined) {
        console.error(
            `${script} is not in ${release}: the page was open since another release, name it with RELEASE=`,
        );
        return null;
    }
    const json = await readFile(join(MAPS, release, app, `${script}.map`), "utf8");
    return {
        folder: posix.join("frontend", app, BUILT_SCRIPTS),
        map: new SourceMap(JSON.parse(json) as SourceMapPayload),
    };
}

async function traceStack(stack: string, release: string): Promise<string> {
    const scripts = new Set([...stack.matchAll(PLACE)].map(({ groups }) => groups?.script ?? ""));
    const maps = new Map(
        await Promise.all(
            [...scripts].map(async (script) => [script, await readMap(release, script)] as const),
        ),
    );
    return stack.replaceAll(PLACE, (place, script: string, line: string, column: string) => {
        const found = maps.get(script) ?? null;
        const origin = found?.map.findOrigin(Number(line), Number(column));
        if (found === null || origin === undefined || !("fileName" in origin)) {
            return place;
        }
        const file = posix.join(found.folder, origin.fileName).split(DEPENDENCIES).at(-1);
        return `${file}:${origin.lineNumber}`;
    });
}

async function describe(
    { count, first, last }: RepeatedError,
    wantedRelease: string,
): Promise<string> {
    const release = wantedRelease || first.release;
    const isTraceable = first.stack !== "" && (await prepareMaps(release));
    const when = count === 1 ? first.time : `${count} times, ${first.time} to ${last.time}`;
    const stack = isTraceable ? await traceStack(first.stack, release) : first.stack;
    return [
        `== ${first.app} ${first.code} on ${first.page} (${release}), ${when}`,
        first.error,
        ...stack.split("\n").filter((line) => line !== "" && line !== first.error),
        first.user_agent,
        "",
    ]
        .join("\n")
        .replaceAll(CONTROL_CHARACTERS, "?");
}

async function main([log = "", wantedRelease = ""]: readonly string[]): Promise<void> {
    const text = await readFile(log, "utf8");
    const repeated = groupRepeated(
        text
            .split("\n")
            .map(readBrowserError)
            .filter((error): error is BrowserError => error !== null),
    );
    if (repeated.length === 0) {
        console.log(`No browser errors in ${log}`);
        return;
    }
    for (const error of repeated) {
        console.log(await describe(error, wantedRelease));
    }
}

await main(process.argv.slice(2));
