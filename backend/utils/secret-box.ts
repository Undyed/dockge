import crypto from "node:crypto";

/**
 * Symmetric encryption for values that must be stored in the database but read
 * back later (currently the agent passwords).
 *
 * AES-256-GCM is used so that tampering is detected as well. The stored format is
 * `enc:v1:<iv>:<tag>:<ciphertext>` (all base64), which keeps legacy plaintext
 * rows readable and makes the scheme recognisable/upgradable.
 */

const PREFIX = "enc:v1:";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;

/**
 * Encrypt a value
 * @param plaintext Value to encrypt
 * @param key 32-byte key
 * @returns Encoded ciphertext, safe to store in a text column
 */
export function encryptSecret(plaintext: string, key: Buffer): string {
    if (key.length !== KEY_LENGTH) {
        throw new Error("Encryption key must be 32 bytes");
    }

    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([ cipher.update(plaintext, "utf-8"), cipher.final() ]);
    const tag = cipher.getAuthTag();

    return PREFIX
        + iv.toString("base64") + ":"
        + tag.toString("base64") + ":"
        + ciphertext.toString("base64");
}

/**
 * Decrypt a value produced by {@link encryptSecret}.
 *
 * Values without the `enc:v1:` prefix are returned unchanged, so rows written
 * before encryption was introduced keep working.
 * @param stored Stored value
 * @param key 32-byte key
 * @returns Plaintext value
 * @throws {Error} The value is encrypted but malformed, or the authentication tag does not match
 */
export function decryptSecret(stored: string, key: Buffer): string {
    if (!isEncrypted(stored)) {
        return stored;
    }

    const parts = stored.slice(PREFIX.length).split(":");

    if (parts.length !== 3) {
        throw new Error("Malformed encrypted value");
    }

    const [ ivB64, tagB64, ciphertextB64 ] = parts;
    const iv = Buffer.from(ivB64, "base64");
    const tag = Buffer.from(tagB64, "base64");

    if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) {
        throw new Error("Malformed encrypted value");
    }

    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([
        decipher.update(Buffer.from(ciphertextB64, "base64")),
        decipher.final(),
    ]).toString("utf-8");
}

/**
 * Whether a stored value is already encrypted
 * @param stored Stored value
 * @returns Whether it carries the encryption prefix
 */
export function isEncrypted(stored: string): boolean {
    return typeof stored === "string" && stored.startsWith(PREFIX);
}
