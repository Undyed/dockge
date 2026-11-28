import assert from "assert";
import crypto from "node:crypto";
import { decryptSecret, encryptSecret, isEncrypted } from "../../backend/utils/secret-box";

/**
 * Tests for the agent password encryption.
 *
 * Agent passwords used to be stored as plaintext, so anyone who obtained the
 * database file (backup, shared volume, host compromise) could log into every
 * connected Dockge instance.
 */

const KEY = crypto.randomBytes(32);

function testRoundTrip() {
    const values = [
        "p", // the shortest realistic value
        "correct horse battery staple",
        "p@ss:with:colons and spaces",
        "emoji 🔐 password",
        "",
    ];

    for (const value of values) {
        const encrypted = encryptSecret(value, KEY);

        assert.ok(isEncrypted(encrypted), "value must be marked as encrypted");
        assert.ok(encrypted.startsWith("enc:v1:"), "value must carry the version prefix");
        assert.strictEqual(decryptSecret(encrypted, KEY), value, `round trip for ${JSON.stringify(value)}`);
    }

    console.log("[ok] encrypt/decrypt round trip");
}

function testRandomIv() {
    const first = encryptSecret("same-password", KEY);
    const second = encryptSecret("same-password", KEY);

    assert.notStrictEqual(first, second, "each value must use a fresh IV");

    console.log("[ok] IV is random per encryption");
}

function testLegacyPlaintext() {
    // Rows written before encryption was introduced have no prefix
    assert.strictEqual(isEncrypted("old-plaintext-password"), false);
    assert.strictEqual(decryptSecret("old-plaintext-password", KEY), "old-plaintext-password");

    console.log("[ok] legacy plaintext rows still readable");
}

function testTampering() {
    const encrypted = encryptSecret("secret-value", KEY);
    const parts = encrypted.split(":");

    // Flip the last character of the ciphertext
    const last = parts[4];
    const tamperedLast = last.slice(0, -1) + (last.endsWith("A") ? "B" : "A");
    const tampered = [ ...parts.slice(0, 4), tamperedLast ].join(":");

    assert.throws(() => decryptSecret(tampered, KEY), /unable to authenticate|bad decrypt|Unsupported state/i, "tampering must be detected");

    // Truncated / malformed values must not silently succeed
    assert.throws(() => decryptSecret("enc:v1:onlyonepart", KEY), /Malformed/);
    assert.throws(() => decryptSecret("enc:v1:aaaa:bbbb:cccc", KEY), /Malformed/);

    console.log("[ok] tampering and malformed values are rejected");
}

function testWrongKey() {
    const encrypted = encryptSecret("secret-value", KEY);

    assert.throws(() => decryptSecret(encrypted, crypto.randomBytes(32)), /unable to authenticate|bad decrypt|Unsupported state/i);
    assert.throws(() => encryptSecret("value", crypto.randomBytes(16)), /32 bytes/);

    console.log("[ok] wrong key is rejected");
}

function main() {
    testRoundTrip();
    testRandomIv();
    testLegacyPlaintext();
    testTampering();
    testWrongKey();
    console.log("Secret box tests passed");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
