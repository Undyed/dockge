import crypto from "node:crypto";
import { SettingRepo } from "./repositories/setting-repo";
import { decryptSecret, encryptSecret } from "./utils/secret-box";

/**
 * Key handling for the encrypted agent credentials.
 *
 * The key is generated on first use and kept in the settings table, so it
 * survives restarts and stays next to (but separate from) the encrypted values.
 *
 * `SettingRepo` is used directly instead of `Settings.get()` on purpose: the
 * latter starts a global cache-cleaner interval, which is unwanted here.
 */

const KEY_SETTING = "agentSecretKey";

let cachedKey: Buffer | null = null;

/**
 * Read a setting and parse it the same way `Settings.get()` does
 * @param key Setting key
 * @returns Parsed value, or null when unset
 */
async function readSetting(key: string): Promise<unknown> {
    const raw = await SettingRepo.getValueByKey(key);

    if (raw === null) {
        return null;
    }

    try {
        return JSON.parse(raw);
    } catch {
        return raw;
    }
}

/**
 * Load the agent encryption key, generating it when missing
 * @returns 32-byte key
 */
async function getKey(): Promise<Buffer> {
    if (cachedKey) {
        return cachedKey;
    }

    const stored = await readSetting(KEY_SETTING);
    let hex: string;

    if (typeof stored === "string" && stored.length === 64) {
        hex = stored;
    } else {
        hex = crypto.randomBytes(32).toString("hex");
        await SettingRepo.set(KEY_SETTING, hex, null);
    }

    cachedKey = Buffer.from(hex, "hex");

    return cachedKey;
}

/**
 * Encrypt an agent password before it is written to the database
 * @param password Plaintext password
 * @returns Encrypted value
 */
export async function encryptAgentPassword(password: string): Promise<string> {
    return encryptSecret(password, await getKey());
}

/**
 * Decrypt an agent password read from the database.
 *
 * Values stored before this change are plaintext and are returned as-is.
 * @param stored Stored value
 * @returns Plaintext password
 */
export async function decryptAgentPassword(stored: string): Promise<string> {
    return decryptSecret(stored, await getKey());
}
