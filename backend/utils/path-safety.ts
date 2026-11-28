import path from "path";

/**
 * Check whether a path stays inside a base directory.
 *
 * Both arguments are resolved first, so relative segments and `..` are
 * normalised before the comparison. The path must equal the base directory
 * itself or start with `base + path.sep` (a plain `startsWith` on the base
 * string would also accept a sibling directory such as `/opt/stacks-evil`).
 * @param baseDir The directory the path must stay in
 * @param targetPath The path to check
 * @returns Whether the path is the base directory or one of its descendants
 */
export function isPathInside(baseDir: string, targetPath: string): boolean {
    const base = path.resolve(baseDir);
    const target = path.resolve(targetPath);

    return target === base || target.startsWith(base + path.sep);
}
