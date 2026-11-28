import assert from "assert";
import {
    base32Decode,
    base32Encode,
    generateSecret,
    hotp,
    keyUri,
    totp,
    verifyTotp,
} from "../../backend/utils/totp";

/**
 * Tests for the in-house TOTP implementation.
 *
 * Before this change the 2FA login path referenced a `notp` module that was
 * never a dependency, so it threw at runtime and 2FA could not be used at all.
 */

// RFC 4226 / RFC 6238 use the ASCII string "12345678901234567890" as SHA-1 seed
const RFC_KEY = Buffer.from("12345678901234567890", "ascii");
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

function testHotpVectors() {
    const expected = [
        "755224",
        "287082",
        "359152",
        "969429",
        "338314",
        "254676",
        "287922",
        "162583",
        "399871",
        "520489",
    ];

    expected.forEach((code, counter) => {
        assert.strictEqual(hotp(RFC_KEY, counter), code, `HOTP counter ${counter}`);
    });

    console.log("[ok] RFC 4226 HOTP test vectors");
}

function testTotpVectors() {
    // RFC 6238 appendix B, SHA-1, 8 digits
    const vectors: [number, string][] = [
        [ 59, "94287082" ],
        [ 1111111109, "07081804" ],
        [ 1111111111, "14050471" ],
        [ 1234567890, "89005924" ],
        [ 2000000000, "69279037" ],
        [ 20000000000, "65353130" ],
    ];

    for (const [ seconds, code ] of vectors) {
        assert.strictEqual(totp(RFC_SECRET, seconds * 1000, 8), code, `TOTP at T=${seconds}`);
    }

    console.log("[ok] RFC 6238 TOTP test vectors");
}

function testBase32RoundTrip() {
    const buffer = Buffer.from([ 0, 1, 2, 250, 251, 252, 253, 254, 255 ]);
    const encoded = base32Encode(buffer);

    assert.deepStrictEqual(base32Decode(encoded), buffer, "base32 round trip");
    assert.deepStrictEqual(base32Decode(RFC_SECRET), RFC_KEY, "RFC seed decodes correctly");

    // Padding must be tolerated, apps sometimes include it
    assert.deepStrictEqual(base32Decode(RFC_SECRET + "===="), RFC_KEY, "padding is ignored");
    assert.deepStrictEqual(base32Decode(RFC_SECRET.toLowerCase()), RFC_KEY, "lowercase is accepted");

    assert.throws(() => base32Decode("GEZD1"), /Invalid base32/);

    console.log("[ok] base32 encode/decode");
}

function testGenerateAndVerify() {
    const secret = generateSecret();

    assert.strictEqual(secret.length, 32, "20 bytes encode to 32 base32 characters");
    assert.match(secret, /^[A-Z2-7]+$/, "secret only contains base32 characters");

    const now = Date.now();
    const code = totp(secret, now);

    assert.strictEqual(verifyTotp(secret, code, 1, now), true, "current code is accepted");
    assert.strictEqual(verifyTotp(secret, code, 0, now + 60_000), false, "code is rejected two steps later");
    assert.strictEqual(verifyTotp(secret, code, 1, now + 30_000), true, "previous step is accepted with window 1");
    assert.strictEqual(verifyTotp(secret, code, 1, now + 60_000), false, "window 1 does not accept 2 steps back");

    // Codes from other secrets must never match
    assert.strictEqual(verifyTotp(generateSecret(), code, 1, now), false, "code from another secret is rejected");

    console.log("[ok] generated secret round trip");
}

function testInvalidInput() {
    const secret = generateSecret();
    const code = totp(secret);

    assert.strictEqual(verifyTotp(undefined, code), false, "missing secret");
    assert.strictEqual(verifyTotp(null, code), false, "null secret");
    assert.strictEqual(verifyTotp("", code), false, "empty secret");
    assert.strictEqual(verifyTotp(secret, undefined), false, "missing token");
    assert.strictEqual(verifyTotp(secret, ""), false, "empty token");
    assert.strictEqual(verifyTotp(secret, 123456), false, "numeric token is rejected (must be a string)");
    assert.strictEqual(verifyTotp(secret, code.slice(0, 5)), false, "5-digit token");
    assert.strictEqual(verifyTotp(secret, code + "0"), false, "7-digit token");
    assert.strictEqual(verifyTotp(secret, "abcdef"), false, "non-numeric token");

    console.log("[ok] invalid input is rejected");
}

function testKeyUri() {
    const secret = generateSecret();
    const uri = keyUri("Dockge", "admin", secret);

    assert.ok(uri.startsWith("otpauth://totp/Dockge:admin?"), `unexpected uri: ${uri}`);
    assert.ok(uri.includes(`secret=${secret}`), "uri contains the secret");
    assert.ok(uri.includes("issuer=Dockge"), "uri contains the issuer");
    assert.ok(uri.includes("digits=6"), "uri contains the digit count");
    assert.ok(uri.includes("period=30"), "uri contains the period");

    // Account names are URL encoded
    assert.ok(keyUri("Dockge", "a b", secret).includes("Dockge:a%20b"), "account is encoded");

    console.log("[ok] otpauth uri");
}

function main() {
    testHotpVectors();
    testTotpVectors();
    testBase32RoundTrip();
    testGenerateAndVerify();
    testInvalidInput();
    testKeyUri();
    console.log("TOTP tests passed");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
