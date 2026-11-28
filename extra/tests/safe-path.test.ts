import assert from "assert";
import fs from "fs";
import path from "path";
import { resolveInside } from "../../backend/utils/safe-path";

/**
 * Tests for the file editor path resolution.
 *
 * The previous prefix check worked on `path.resolve()` output only, so a symlink
 * placed inside the stacks directory could be used to read or overwrite any file
 * the Dockge process can reach.
 */

const tmpRoot = path.join(process.cwd(), "tmp", "safe-path-" + Date.now());

function setup() {
    fs.rmSync(tmpRoot, {
        recursive: true,
        force: true,
    });
    fs.mkdirSync(path.join(tmpRoot, "stacks", "demo"), {
        recursive: true,
    });
    fs.mkdirSync(path.join(tmpRoot, "outside"), {
        recursive: true,
    });

    fs.writeFileSync(path.join(tmpRoot, "stacks", "demo", "compose.yaml"), "services: {}\n");
    fs.writeFileSync(path.join(tmpRoot, "outside", "secret.txt"), "top secret\n");
}

function teardown() {
    fs.rmSync(tmpRoot, {
        recursive: true,
        force: true,
    });
}

async function testNormalPaths() {
    const stacksRoot = path.join(tmpRoot, "stacks");

    const dir = await resolveInside(stacksRoot, "demo");
    assert.strictEqual(dir, fs.realpathSync(path.join(stacksRoot, "demo")), "stack dir resolves");

    const file = await resolveInside(dir, "compose.yaml");
    assert.strictEqual(file, fs.realpathSync(path.join(stacksRoot, "demo", "compose.yaml")), "file resolves");

    // A file that does not exist yet (saving a new one) must still be allowed
    const newFile = await resolveInside(dir, "notes.txt");
    assert.strictEqual(path.dirname(newFile), dir, "new file stays in the stack dir");

    console.log("[ok] normal paths resolve");
}

async function testTraversal() {
    const stacksRoot = path.join(tmpRoot, "stacks");
    const dir = await resolveInside(stacksRoot, "demo");

    await assert.rejects(() => resolveInside(stacksRoot, "../outside"), /Invalid/, "relative traversal is rejected");
    await assert.rejects(() => resolveInside(dir, "../../outside/secret.txt"), /Invalid/, "deep traversal is rejected");
    await assert.rejects(() => resolveInside(dir, "/etc/passwd"), /Invalid/, "absolute path is rejected");
    await assert.rejects(() => resolveInside(stacksRoot, "demo/../../outside"), /Invalid/, "traversal after a segment is rejected");

    console.log("[ok] traversal is rejected");
}

async function testSymlinkEscape() {
    const stacksRoot = path.join(tmpRoot, "stacks");
    const demo = path.join(stacksRoot, "demo");

    // Classic symlink attack: a link inside the stack dir pointing outside
    fs.symlinkSync(path.join(tmpRoot, "outside", "secret.txt"), path.join(demo, "linked-secret.txt"));
    fs.symlinkSync(path.join(tmpRoot, "outside"), path.join(demo, "linked-dir"));

    await assert.rejects(
        () => resolveInside(demo, "linked-secret.txt"),
        /Invalid/,
        "file symlink pointing outside is rejected"
    );

    await assert.rejects(
        () => resolveInside(demo, "linked-dir/secret.txt"),
        /Invalid/,
        "directory symlink pointing outside is rejected"
    );

    // Writing a *new* file through a symlinked parent must be rejected too
    await assert.rejects(
        () => resolveInside(demo, "linked-dir/new-file.txt"),
        /Invalid/,
        "new file through a symlinked parent is rejected"
    );

    // A stack directory that is itself a symlink to outside is rejected
    fs.symlinkSync(path.join(tmpRoot, "outside"), path.join(stacksRoot, "evil"));
    await assert.rejects(() => resolveInside(stacksRoot, "evil"), /Invalid/, "symlinked stack directory is rejected");

    console.log("[ok] symlink escapes are rejected");
}

async function testSymlinkInsideIsAllowed() {
    const stacksRoot = path.join(tmpRoot, "stacks");
    const demo = path.join(stacksRoot, "demo");

    // A symlink that stays inside the root is fine
    fs.symlinkSync(path.join(demo, "compose.yaml"), path.join(demo, "alias.yaml"));

    const resolved = await resolveInside(demo, "alias.yaml");
    assert.strictEqual(resolved, fs.realpathSync(path.join(demo, "compose.yaml")), "internal symlink resolves inside");

    console.log("[ok] symlinks staying inside are allowed");
}

async function main() {
    setup();

    try {
        await testNormalPaths();
        await testTraversal();
        await testSymlinkEscape();
        await testSymlinkInsideIsAllowed();
        console.log("Safe path tests passed");
    } finally {
        teardown();
    }
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
