import assert from "assert";
import {
    DUMMY_PASSWORD_HASH,
    generatePasswordHash,
    needRehashPassword,
    verifyPassword
} from "../../backend/password-hash";

/**
 * Tests for the password helpers, focused on the user-enumeration fix.
 *
 * The login path used to skip bcrypt entirely when the account did not exist, so
 * the response time revealed whether a username was valid. A dummy hash is now
 * compared instead.
 */

function testDummyHashShape() {
    assert.match(DUMMY_PASSWORD_HASH, /^\$2[aby]\$10\$/, "dummy hash must be a bcrypt hash with cost 10");
    assert.strictEqual(DUMMY_PASSWORD_HASH.length, 60, "bcrypt hashes are 60 characters long");

    console.log("[ok] dummy hash looks like a real bcrypt hash");
}

function testDummyHashNeverMatches() {
    for (const candidate of [ "", "password", "admin", "changeme", "123456" ]) {
        assert.strictEqual(verifyPassword(candidate, DUMMY_PASSWORD_HASH), false, `must not match ${JSON.stringify(candidate)}`);
    }

    console.log("[ok] dummy hash never matches a password");
}

function testRoundTrip() {
    const hash = generatePasswordHash("correct horse battery staple");

    assert.strictEqual(verifyPassword("correct horse battery staple", hash), true);
    assert.strictEqual(verifyPassword("wrong password", hash), false);
    assert.strictEqual(needRehashPassword(hash), false);

    console.log("[ok] hash/verify round trip");
}

function testDummyCompareIsNotFree() {
    // The whole point of the dummy hash: the "user does not exist" path must pay
    // for a bcrypt comparison (~10ms at cost 10) instead of returning instantly.
    const started = Date.now();
    verifyPassword("some password", DUMMY_PASSWORD_HASH);
    const elapsed = Date.now() - started;

    assert.ok(elapsed >= 10, `dummy compare should take real time, took ${elapsed}ms`);

    console.log(`[ok] dummy compare takes ${elapsed}ms (not an instant return)`);
}

function main() {
    testDummyHashShape();
    testDummyHashNeverMatches();
    testRoundTrip();
    testDummyCompareIsNotFree();
    console.log("Password hash tests passed");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
