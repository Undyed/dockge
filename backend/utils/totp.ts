import crypto from "node:crypto";

/**
 * Minimal TOTP (RFC 6238) / HOTP (RFC 4226) implementation on top of node:crypto.
 *
 * Implemented in-house on purpose: the previous code referenced a `notp` module
 * that was never a dependency, so 2FA could not work at all. Adding a
 * dependency for ~40 lines of HMAC maths is not worth the supply-chain surface.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const TOTP_PERIOD = 30;
export const TOTP_DIGITS = 6;

/**
 * Encode a buffer as base32 without padding (the format authenticator apps expect)
 * @param buffer Bytes to encode
 * @returns Base32 string
 */
export function base32Encode(buffer: Buffer): string {
    let bits = 0;
    let value = 0;
    let output = "";

    for (const byte of buffer) {
        value = (value << 8) | byte;
        bits += 8;

        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }

    if (bits > 0) {
        output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }

    return output;
}

/**
 * Decode a base32 string
 * @param input Base32 string (padding is ignored)
 * @returns Decoded bytes
 * @throws {Error} The string contains a character outside the base32 alphabet
 */
export function base32Decode(input: string): Buffer {
    const clean = input.toUpperCase().replace(/=+$/, "");

    let bits = 0;
    let value = 0;
    const bytes: number[] = [];

    for (const char of clean) {
        const index = BASE32_ALPHABET.indexOf(char);

        if (index === -1) {
            throw new Error("Invalid base32 string");
        }

        value = (value << 5) | index;
        bits += 5;

        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
        }
    }

    return Buffer.from(bytes);
}

/**
 * Generate a new random base32 secret
 * @param bytes Amount of entropy, 20 bytes is what RFC 4226 recommends
 * @returns Base32 secret
 */
export function generateSecret(bytes = 20): string {
    return base32Encode(crypto.randomBytes(bytes));
}

/**
 * HOTP value for a counter (RFC 4226)
 * @param key Shared secret
 * @param counter Moving factor
 * @param digits Amount of digits
 * @returns Zero-padded decimal code
 */
export function hotp(key: Buffer, counter: number, digits = TOTP_DIGITS): string {
    const message = Buffer.alloc(8);
    message.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
    message.writeUInt32BE(counter >>> 0, 4);

    const hmac = crypto.createHmac("sha1", key).update(message).digest();

    // Dynamic truncation (RFC 4226 section 5.3)
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary = ((hmac[offset] & 0x7f) << 24)
        | (hmac[offset + 1] << 16)
        | (hmac[offset + 2] << 8)
        | hmac[offset + 3];

    return (binary % (10 ** digits)).toString().padStart(digits, "0");
}

/**
 * TOTP value for a timestamp (RFC 6238)
 * @param secret Base32 secret
 * @param timestamp Timestamp in milliseconds
 * @param digits Amount of digits
 * @param period Time step in seconds
 * @returns Zero-padded decimal code
 */
export function totp(secret: string, timestamp = Date.now(), digits = TOTP_DIGITS, period = TOTP_PERIOD): string {
    const counter = Math.floor(timestamp / 1000 / period);
    return hotp(base32Decode(secret), counter, digits);
}

/**
 * Compare two strings without leaking their content through timing
 * @param a First string
 * @param b Second string
 * @returns Whether both strings are equal
 */
function timingSafeEqual(a: string, b: string): boolean {
    const bufferA = Buffer.from(a, "utf-8");
    const bufferB = Buffer.from(b, "utf-8");

    if (bufferA.length !== bufferB.length) {
        return false;
    }

    return crypto.timingSafeEqual(bufferA, bufferB);
}

/**
 * Verify a TOTP code, tolerating clock drift of `window` steps in both directions
 * @param secret Base32 secret
 * @param token Code entered by the user
 * @param window Amount of time steps to accept around the current one
 * @param timestamp Timestamp in milliseconds
 * @returns Whether the code is valid
 */
export function verifyTotp(secret: string | null | undefined, token: unknown, window = 1, timestamp = Date.now()): boolean {
    if (!secret || typeof token !== "string" || !/^\d{6}$/.test(token)) {
        return false;
    }

    const key = base32Decode(secret);
    const counter = Math.floor(timestamp / 1000 / TOTP_PERIOD);

    for (let i = -window; i <= window; i++) {
        if (counter + i < 0) {
            continue;
        }

        if (timingSafeEqual(hotp(key, counter + i), token)) {
            return true;
        }
    }

    return false;
}

/**
 * Build the otpauth:// URI that authenticator apps consume (usually as a QR code)
 * @param issuer Service name shown in the app
 * @param account Account name shown in the app
 * @param secret Base32 secret
 * @returns otpauth URI
 */
export function keyUri(issuer: string, account: string, secret: string): string {
    const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
    const params = new URLSearchParams({
        secret,
        issuer,
        algorithm: "SHA1",
        digits: String(TOTP_DIGITS),
        period: String(TOTP_PERIOD),
    });

    return `otpauth://totp/${label}?${params.toString()}`;
}
