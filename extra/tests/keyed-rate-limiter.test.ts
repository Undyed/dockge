import assert from "assert";
import { KeyedRateLimiter } from "../../backend/rate-limiter";

/**
 * Tests for the per-key rate limiter.
 *
 * Logins used a single global bucket: one client could exhaust it and lock every
 * user out, while an attacker rotating IPs faced no per-account limit.
 */

function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function testPerKeyIsolation() {
    const limiter = new KeyedRateLimiter({
        tokensPerInterval: 2,
        interval: "minute",
        errorMessage: "slow down",
    });

    assert.strictEqual(await limiter.pass("ip-a", () => undefined), true, "first attempt of ip-a");
    assert.strictEqual(await limiter.pass("ip-a", () => undefined), true, "second attempt of ip-a");
    assert.strictEqual(await limiter.pass("ip-a", () => undefined), false, "third attempt of ip-a is limited");

    // A different key must not be affected by ip-a being exhausted
    assert.strictEqual(await limiter.pass("ip-b", () => undefined), true, "ip-b is independent");
    assert.strictEqual(await limiter.pass("ip-b", () => undefined), true);
    assert.strictEqual(await limiter.pass("ip-b", () => undefined), false);

    console.log("[ok] keys are limited independently");
}

async function testCallbackOnLimit() {
    const limiter = new KeyedRateLimiter({
        tokensPerInterval: 1,
        interval: "minute",
        errorMessage: "slow down",
    });

    let reported: unknown = null;

    await limiter.pass("key", () => undefined);
    const allowed = await limiter.pass("key", (err) => {
        reported = err;
    });

    assert.strictEqual(allowed, false);
    assert.deepStrictEqual(reported, {
        ok: false,
        msg: "slow down",
    }, "callback receives the error object");

    console.log("[ok] callback is invoked when the limit is hit");
}

async function testRefill() {
    const limiter = new KeyedRateLimiter({
        tokensPerInterval: 1,
        interval: 100,
        errorMessage: "slow down",
    });

    assert.strictEqual(await limiter.pass("key", () => undefined), true);
    assert.strictEqual(await limiter.pass("key", () => undefined), false, "exhausted");

    await sleep(150);

    assert.strictEqual(await limiter.pass("key", () => undefined), true, "bucket refills over time");

    console.log("[ok] buckets refill");
}

async function testPruning() {
    const limiter = new KeyedRateLimiter({
        tokensPerInterval: 10,
        interval: "minute",
        errorMessage: "slow down",
        ttlMs: 20,
        maxKeys: 5,
    });

    for (let i = 0; i < 5; i++) {
        await limiter.pass(`key-${i}`, () => undefined);
    }

    assert.ok(limiter.size <= 5, "tracked keys stay within maxKeys");

    // Force a sweep after the TTL and add more keys
    await sleep(30);

    for (let i = 0; i < 5; i++) {
        await limiter.pass(`other-${i}`, () => undefined);
    }

    assert.ok(limiter.size <= 5, `stale keys are dropped (size: ${limiter.size})`);

    console.log("[ok] stale buckets are pruned");
}

async function main() {
    await testPerKeyIsolation();
    await testCallbackOnLimit();
    await testRefill();
    await testPruning();
    console.log("Keyed rate limiter tests passed");
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
