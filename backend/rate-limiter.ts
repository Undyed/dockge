// "limit" is bugged in Typescript, use "limiter-es6-compat" instead
// See https://github.com/jhurliman/node-rate-limiter/issues/80
import { RateLimiter, RateLimiterOpts } from "limiter-es6-compat";
import { log } from "./log";

export interface KumaRateLimiterOpts extends RateLimiterOpts {
    errorMessage : string;
}

export type KumaRateLimiterCallback = (err : object) => void;

class KumaRateLimiter {

    errorMessage : string;
    rateLimiter : RateLimiter;

    /**
     * @param {object} config Rate limiter configuration object
     */
    constructor(config : KumaRateLimiterOpts) {
        this.errorMessage = config.errorMessage;
        this.rateLimiter = new RateLimiter(config);
    }

    /**
     * Callback for pass
     * @callback passCB
     * @param {object} err Too many requests
     */

    /**
     * Should the request be passed through
     * @param callback Callback function to call with decision
     * @param {number} num Number of tokens to remove
     * @returns {Promise<boolean>} Should the request be allowed?
     */
    async pass(callback : KumaRateLimiterCallback, num = 1) {
        const remainingRequests = await this.removeTokens(num);
        log.info("rate-limit", "remaining requests: " + remainingRequests);
        if (remainingRequests < 0) {
            if (callback) {
                callback({
                    ok: false,
                    msg: this.errorMessage,
                });
            }
            return false;
        }
        return true;
    }

    /**
     * Remove a given number of tokens
     * @param {number} num Number of tokens to remove
     * @returns {Promise<number>} Number of remaining tokens
     */
    async removeTokens(num = 1) {
        return await this.rateLimiter.removeTokens(num);
    }
}

export interface KeyedRateLimiterOpts {
    tokensPerInterval: number;
    interval: RateLimiterOpts["interval"];
    errorMessage: string;
    /** Keys untouched for longer than this are dropped (default: 10 minutes) */
    ttlMs?: number;
    /** Hard cap on tracked keys (default: 10000) */
    maxKeys?: number;
}

interface Bucket {
    limiter: RateLimiter;
    lastUsed: number;
}

/**
 * Rate limiter with one bucket per key (IP address, user name, ...).
 *
 * The single global {@link KumaRateLimiter} that was used for logins meant one
 * client could exhaust the shared budget and lock everybody out. Buckets are
 * evicted lazily so that an attacker cycling through IPs cannot grow the map
 * without bound.
 */
export class KeyedRateLimiter {
    private readonly buckets = new Map<string, Bucket>();
    private readonly opts: Required<KeyedRateLimiterOpts>;
    private lastSweep = 0;

    constructor(opts: KeyedRateLimiterOpts) {
        this.opts = {
            ttlMs: 10 * 60 * 1000,
            maxKeys: 10000,
            ...opts,
        };
    }

    /**
     * Should the request be passed through
     * @param key Bucket key
     * @param callback Called with an error object when the limit is exceeded
     * @param num Number of tokens to remove
     * @returns Whether the request may proceed
     */
    async pass(key: string, callback: KumaRateLimiterCallback, num = 1): Promise<boolean> {
        const bucket = this.getBucket(key);
        const remaining = await bucket.limiter.removeTokens(num);

        if (remaining < 0) {
            log.info("rate-limit", `Limit exceeded for "${key}", remaining: ${remaining}`);

            if (callback) {
                callback({
                    ok: false,
                    msg: this.opts.errorMessage,
                });
            }

            return false;
        }

        return true;
    }

    /**
     * Number of tracked buckets (exposed for tests and diagnostics)
     * @returns Amount of keys currently tracked
     */
    get size(): number {
        return this.buckets.size;
    }

    /**
     * Get (or create) the bucket of a key
     * @param key Bucket key
     * @returns The bucket
     */
    private getBucket(key: string): Bucket {
        this.sweepIfNeeded();

        let bucket = this.buckets.get(key);

        if (!bucket) {
            bucket = {
                limiter: new RateLimiter({
                    tokensPerInterval: this.opts.tokensPerInterval,
                    interval: this.opts.interval,
                    fireImmediately: true,
                }),
                lastUsed: Date.now(),
            };
            this.buckets.set(key, bucket);
        }

        bucket.lastUsed = Date.now();

        return bucket;
    }

    /**
     * Drop stale buckets, at most once per minute unless the map is full
     * @returns {void}
     */
    private sweepIfNeeded() {
        const now = Date.now();
        const overCapacity = this.buckets.size >= this.opts.maxKeys;

        if (!overCapacity && now - this.lastSweep < 60 * 1000) {
            return;
        }

        this.lastSweep = now;

        for (const [ key, bucket ] of this.buckets) {
            if (now - bucket.lastUsed > this.opts.ttlMs) {
                this.buckets.delete(key);
            }
        }

        // Still over capacity: drop the oldest entries until there is room
        if (this.buckets.size >= this.opts.maxKeys) {
            const sorted = [ ...this.buckets.entries() ].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
            const removeCount = this.buckets.size - this.opts.maxKeys + 1;

            for (let i = 0; i < removeCount; i++) {
                this.buckets.delete(sorted[i][0]);
            }
        }
    }
}

/**
 * Login attempts per client IP. Replaces the previous global limiter, which one
 * client could exhaust to lock every user out.
 */
export const loginIpRateLimiter = new KeyedRateLimiter({
    tokensPerInterval: 20,
    interval: "minute",
    errorMessage: "Too frequently, try again later.",
});

/**
 * Login attempts per user name, so that guessing one account is limited even
 * when the attacker rotates IPs.
 */
export const loginUserRateLimiter = new KeyedRateLimiter({
    tokensPerInterval: 10,
    interval: "minute",
    errorMessage: "Too frequently, try again later.",
});

/**
 * Token logins per client IP. `jwt.verify()` is cheap but not free, and this
 * event was previously not rate limited at all.
 */
export const tokenLoginRateLimiter = new KeyedRateLimiter({
    tokensPerInterval: 60,
    interval: "minute",
    errorMessage: "Too frequently, try again later.",
});

/**
 * Hard backstop keyed on the TCP peer address, which cannot be spoofed.
 *
 * `getClientIP()` returns the value of X-Forwarded-For when trustProxy is on, so
 * a client rotating that header would otherwise get a fresh per-IP bucket for
 * every request and could burn the server's CPU on bcrypt without limit. Behind
 * a reverse proxy all clients share this key, hence the generous budget.
 */
export const loginTransportRateLimiter = new KeyedRateLimiter({
    tokensPerInterval: 60,
    interval: "minute",
    errorMessage: "Too frequently, try again later.",
});

export const apiRateLimiter = new KumaRateLimiter({
    tokensPerInterval: 60,
    interval: "minute",
    fireImmediately: true,
    errorMessage: "Too frequently, try again later."
});

/**
 * 2FA attempts per client IP.
 *
 * Keyed on purpose: with a single shared bucket, anyone holding the password
 * could exhaust it and make the legitimate user unable to complete a 2FA login.
 */
export const twoFaIpRateLimiter = new KeyedRateLimiter({
    tokensPerInterval: 10,
    interval: "minute",
    errorMessage: "Too frequently, try again later.",
});

/**
 * 2FA attempts per account. Caps code guessing even when it is spread over many
 * source addresses.
 */
export const twoFaUserRateLimiter = new KeyedRateLimiter({
    tokensPerInterval: 30,
    interval: "minute",
    errorMessage: "Too frequently, try again later.",
});

/**
 * First-run setup: only a handful of attempts per minute are ever legitimate.
 * Mainly protects the bcrypt hashing behind the unauthenticated "setup" event.
 */
export const setupRateLimiter = new KumaRateLimiter({
    tokensPerInterval: 5,
    interval: "minute",
    fireImmediately: true,
    errorMessage: "Too frequently, try again later."
});
