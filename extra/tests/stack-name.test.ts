import assert from "assert";
import path from "path";
import { isValidStackName } from "../../common/util-common";
import { isPathInside } from "../../backend/utils/path-safety";

/**
 * Regression tests for the stack-name path traversal fix (upstream #994).
 *
 * The stack name is client-controlled and is used to build filesystem paths as
 * well as the `docker compose` working directory, so it must never be able to
 * escape the stacks root.
 */

const validNames = [
    "a",
    "stack1",
    "my-stack",
    "my_stack",
    "1",
    "stack-1_2",
];

const invalidNames = [
    "",
    ".",
    "..",
    "../etc",
    "../../etc/passwd",
    "../../../../tmp/evil",
    "a/b",
    "a/b/../c",
    "/etc",
    "\\etc",
    "a\\b",
    "a b",
    "a\tb",
    "a\nb",
    "a.b",
    "MyStack",
    "a%2f..",
    "a\u0000b",
    "a..b/..",
];

function testValidStackName() {
    for (const name of validNames) {
        assert.strictEqual(isValidStackName(name), true, `should accept stack name: ${JSON.stringify(name)}`);
    }

    for (const name of invalidNames) {
        assert.strictEqual(isValidStackName(name), false, `should reject stack name: ${JSON.stringify(name)}`);
    }

    const nonStrings = [
        undefined,
        null,
        1,
        true,
        {},
        [],
    ];

    for (const value of nonStrings) {
        assert.strictEqual(isValidStackName(value), false, `should reject non-string: ${JSON.stringify(value)}`);
    }

    console.log(`[ok] isValidStackName: ${validNames.length} accepted, ${invalidNames.length} rejected`);
}

function testIsPathInside() {
    const stacksRoot = "/opt/stacks";

    // Legitimate stack directories
    assert.strictEqual(isPathInside(stacksRoot, path.join(stacksRoot, "my-stack")), true);
    assert.strictEqual(isPathInside(stacksRoot, stacksRoot), true);

    // Traversal attempts must be rejected
    for (const target of [
        "/opt/stacks-evil",
        "/opt/stacks-evil/stack",
        "/etc",
        "/opt",
        "/opt/stacks/../etc",
        "/opt/stacks/../../etc/passwd",
    ]) {
        assert.strictEqual(isPathInside(stacksRoot, target), false, `should be outside: ${target}`);
    }

    // A name that escaped the root through path.join() is caught as well
    assert.strictEqual(
        isPathInside(stacksRoot, path.join(stacksRoot, "../../etc")),
        false,
        "path.join() traversal should be outside"
    );

    // Relative stacks dir (default in some setups) must behave the same
    assert.strictEqual(isPathInside("./stacks", "stacks/my-stack"), true);
    assert.strictEqual(isPathInside("./stacks", "etc"), false);

    console.log("[ok] isPathInside: legit paths accepted, traversal paths rejected");
}

function main() {
    testValidStackName();
    testIsPathInside();
    console.log("All stack name tests passed.");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
