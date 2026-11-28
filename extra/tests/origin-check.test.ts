import assert from "assert";
import { checkSocketOrigin } from "../../backend/utils/origin-check";

/**
 * Tests for the Socket.IO origin check.
 *
 * The check itself was inline and its escape hatch was named after another
 * project (UPTIME_KUMA_WS_ORIGIN_CHECK), which made it easy to miss when
 * auditing Dockge's own configuration.
 */

function testMatchingOrigin() {
    assert.deepStrictEqual(checkSocketOrigin("http://localhost:5001", "localhost:5001"), {
        allowed: true,
    });
    assert.deepStrictEqual(checkSocketOrigin("https://dockge.example.com", "dockge.example.com"), {
        allowed: true,
    });

    console.log("[ok] matching origin and host are allowed");
}

function testMismatchedOrigin() {
    const result = checkSocketOrigin("http://evil.example.com", "dockge.example.com");

    assert.strictEqual(result.allowed, false);
    assert.match(String(result.reason), /does not match host/);

    console.log("[ok] mismatched origin is rejected");
}

function testInvalidOrigin() {
    for (const origin of [ "not a url", "://missing-scheme", "" ]) {
        const result = checkSocketOrigin(origin, "dockge.example.com");

        if (origin === "") {
            // Empty origin is treated as "not a browser"
            assert.strictEqual(result.allowed, true, "empty origin is allowed");
        } else {
            assert.strictEqual(result.allowed, false, `invalid origin ${origin} is rejected`);
            assert.match(String(result.reason), /Invalid origin/);
        }
    }

    console.log("[ok] invalid origins are rejected");
}

function testMissingOrigin() {
    // Agents connect server-to-server and do not send an Origin header
    assert.deepStrictEqual(checkSocketOrigin(undefined, "dockge.example.com"), {
        allowed: true,
    });

    console.log("[ok] missing origin (agent) is allowed");
}

function testPortMatters() {
    assert.strictEqual(checkSocketOrigin("http://localhost:5001", "localhost:5002").allowed, false);
    assert.strictEqual(checkSocketOrigin("http://localhost", "localhost:5001").allowed, false);

    console.log("[ok] the port is part of the comparison");
}

function main() {
    testMatchingOrigin();
    testMismatchedOrigin();
    testInvalidOrigin();
    testMissingOrigin();
    testPortMatters();
    console.log("Origin check tests passed");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
