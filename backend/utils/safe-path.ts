import fs from "fs/promises";
import path from "path";
import { isPathInside } from "./path-safety";

/**
 * Resolve a path and guarantee it stays inside a base directory, following
 * symbolic links.
 *
 * A prefix check on `path.resolve()` is not enough: a symlink placed inside the
 * base directory can point anywhere, and every `fs` call would happily follow it.
 */

/**
 * Resolve a path, falling back to the input when it does not exist
 * @param target Path to resolve
 * @returns Real path, or the resolved input
 */
async function realpathOrSelf(target: string): Promise<string> {
    try {
        return await fs.realpath(target);
    } catch {
        return path.resolve(target);
    }
}

/**
 * Resolve `candidate` inside `base`, following symlinks when possible.
 *
 * When the target does not exist yet (saving a new file), its parent directory is
 * resolved instead, so that a symlinked parent cannot be used to escape either.
 * @param base Directory the result must stay in
 * @param candidate Path relative to `base`, or absolute
 * @param message Error message when the path escapes
 * @returns Real path of the candidate
 * @throws {Error} The resolved path is outside `base`
 */
export async function resolveInside(base: string, candidate: string, message = "Invalid path"): Promise<string> {
    const realBase = await realpathOrSelf(base);
    const absolute = path.resolve(realBase, candidate);

    if (!isPathInside(realBase, absolute)) {
        throw new Error(message);
    }

    let real: string;

    try {
        real = await fs.realpath(absolute);
    } catch {
        const parent = await realpathOrSelf(path.dirname(absolute));
        real = path.join(parent, path.basename(absolute));
    }

    if (!isPathInside(realBase, real)) {
        throw new Error(message);
    }

    return real;
}
