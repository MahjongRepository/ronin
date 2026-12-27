import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const COMPRESSED_FILE = /^assets\/.*\.(?:js|css|svg|json)$/;
const SMALLEST_FILE_TRAEFIK_COMPRESSES = 1024;
const WINDOW_BITS_AS_IN_TRAEFIK = 18;

const compress = promisify(brotliCompress);

async function writeBrotliCopy(path: string): Promise<void> {
    const content = await readFile(path);
    if (content.length < SMALLEST_FILE_TRAEFIK_COMPRESSES) {
        return;
    }
    const compressed = await compress(content, {
        params: {
            [constants.BROTLI_PARAM_LGWIN]: WINDOW_BITS_AS_IN_TRAEFIK,
            [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
            [constants.BROTLI_PARAM_SIZE_HINT]: content.length,
        },
    });
    await writeFile(`${path}.br`, compressed);
}

/** Writes `<file>.br` beside each hashed text file, which the lobby server sends to a browser that takes Brotli. */
export function brotliCopies() {
    return {
        apply: "build" as const,
        name: "brotli-copies",
        async writeBundle(options: { readonly dir?: string }, bundle: object): Promise<void> {
            const { dir } = options;
            if (dir === undefined) {
                throw new Error("The build has no output directory for the Brotli copies");
            }
            const names = Object.keys(bundle).filter((name) => COMPRESSED_FILE.test(name));
            await Promise.all(names.map((name) => writeBrotliCopy(join(dir, name))));
        },
    };
}
