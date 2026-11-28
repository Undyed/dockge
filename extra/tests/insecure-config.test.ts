import assert from "assert";
import { evaluateDisableAuth } from "../../backend/utils/insecure-config";

/**
 * Tests for the disableAuth guard.
 *
 * `disableAuth` auto-logs-in the first user, so on a reachable interface any
 * visitor becomes an admin. That must not happen silently.
 */

function testAuthEnabled() {
    const result = evaluateDisableAuth({
        disableAuth: false,
        hostname: undefined,
        allowInsecure: false,
    });

    assert.strictEqual(result, null, "nothing to do when auth is enabled");
    console.log("[ok] auth enabled: no decision");
}

function testLoopback() {
    for (const hostname of [ "127.0.0.1", "::1", "localhost", " LocalHost " ]) {
        const result = evaluateDisableAuth({
            disableAuth: true,
            hostname,
            allowInsecure: false,
        });
        assert.ok(result, `expected a decision for ${hostname}`);
        assert.strictEqual(result.block, false, `${hostname} must be allowed`);
        assert.match(result.message, /loopback/, "message mentions loopback");
    }

    console.log("[ok] disableAuth on loopback is allowed with a warning");
}

function testAllInterfacesBlocked() {
    // undefined hostname means "listen on all interfaces" — the dangerous default
    const result = evaluateDisableAuth({
        disableAuth: true,
        hostname: undefined,
        allowInsecure: false,
    });
    assert.ok(result);
    assert.strictEqual(result.block, true, "all interfaces must be refused");
    assert.match(result.message, /all interfaces/);
    assert.match(result.message, /DOCKGE_INSECURE_DISABLE_AUTH/);

    console.log("[ok] disableAuth on all interfaces is refused");
}

function testExplicitAllow() {
    const result = evaluateDisableAuth({
        disableAuth: true,
        hostname: undefined,
        allowInsecure: true,
    });
    assert.ok(result);
    assert.strictEqual(result.block, false, "explicit opt-in must be respected");
    assert.match(result.message, /explicitly allowed/);

    console.log("[ok] explicit opt-in is respected");
}

function testPublicHostnames() {
    for (const hostname of [ "0.0.0.0", "192.168.1.10", "10.0.0.1", "dockge.example.com", "::" ]) {
        const result = evaluateDisableAuth({
            disableAuth: true,
            hostname,
            allowInsecure: false,
        });
        assert.ok(result);
        assert.strictEqual(result.block, true, `${hostname} must be refused`);
        assert.ok(result.message.includes(hostname), "message names the address");
    }

    console.log("[ok] public bind addresses are refused");
}

function main() {
    testAuthEnabled();
    testLoopback();
    testAllInterfacesBlocked();
    testExplicitAllow();
    testPublicHostnames();
    console.log("Insecure config tests passed");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
