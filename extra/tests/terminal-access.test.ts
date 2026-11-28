import assert from "assert";
import { isTerminalOwnedBy } from "../../backend/utils/terminal-access";

/**
 * Tests for terminal ownership.
 *
 * Terminal names embed the endpoint they belong to (`compose-<endpoint>-<stack>`).
 * Handlers used to accept any name, so a socket could read from or write into
 * another instance's terminal — including its scrollback, which may contain
 * secrets printed by `docker compose`.
 */

function testDirectConnection() {
    const endpoint = "";

    // Direct connections produce names with an empty endpoint segment
    assert.strictEqual(isTerminalOwnedBy(endpoint, "compose--mystack"), true);
    assert.strictEqual(isTerminalOwnedBy(endpoint, "combined--mystack"), true);
    assert.strictEqual(isTerminalOwnedBy(endpoint, "container--mycontainer"), true);
    assert.strictEqual(isTerminalOwnedBy(endpoint, "container-exec--mystack-web-0"), true);

    // Terminals of agents belong to another endpoint
    assert.strictEqual(isTerminalOwnedBy(endpoint, "compose-10.0.0.5:5001-mystack"), false);
    assert.strictEqual(isTerminalOwnedBy(endpoint, "combined-home.example.com-mystack"), false);

    console.log("[ok] direct connection only owns its own namespace");
}

function testAgentEndpoint() {
    const endpoint = "10.0.0.5:5001";

    assert.strictEqual(isTerminalOwnedBy(endpoint, "compose-10.0.0.5:5001-mystack"), true);
    assert.strictEqual(isTerminalOwnedBy(endpoint, "combined-10.0.0.5:5001-mystack"), true);
    assert.strictEqual(isTerminalOwnedBy(endpoint, "container-exec-10.0.0.5:5001-stack-web-0"), true);

    // Other endpoints, including the direct namespace, must be refused
    assert.strictEqual(isTerminalOwnedBy(endpoint, "compose--mystack"), false);
    assert.strictEqual(isTerminalOwnedBy(endpoint, "compose-10.0.0.6:5001-mystack"), false);

    console.log("[ok] agent endpoint is scoped correctly");
}

function testPrefixConfusion() {
    // "compose-" + endpoint + "-" must not accept a longer host name
    assert.strictEqual(isTerminalOwnedBy("host:5001", "compose-evilhost:5001-mystack"), false);
    assert.strictEqual(isTerminalOwnedBy("host:5001", "compose-host:50011-mystack"), false);
    assert.strictEqual(isTerminalOwnedBy("host", "compose-hostname-mystack"), false);

    // Guessing another endpoint's stack name must not help
    assert.strictEqual(isTerminalOwnedBy("", "compose-victim:5001-stack"), false);

    console.log("[ok] prefix confusion is not exploitable");
}

function testGlobalTerminals() {
    assert.strictEqual(isTerminalOwnedBy("", "console"), true);
    assert.strictEqual(isTerminalOwnedBy("10.0.0.5:5001", "console"), true);

    console.log("[ok] global console terminal is allowed");
}

function testInvalidInput() {
    assert.strictEqual(isTerminalOwnedBy("", ""), false);
    assert.strictEqual(isTerminalOwnedBy("", "compose-"), false);
    assert.strictEqual(isTerminalOwnedBy("", "mystack"), false);
    // @ts-expect-error runtime input from the socket may not be a string
    assert.strictEqual(isTerminalOwnedBy("", undefined), false);

    console.log("[ok] invalid names are refused");
}

function main() {
    testDirectConnection();
    testAgentEndpoint();
    testPrefixConfusion();
    testGlobalTerminals();
    testInvalidInput();
    console.log("Terminal access tests passed");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
