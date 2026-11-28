import assert from "assert";
import { withSetupLock } from "../../backend/utils/setup-lock";

/**
 * Regression tests for the first-run setup race (TOCTOU).
 *
 * The old handler did `getCount() === 0` and then `create()` as two separate
 * awaits. Two concurrent requests with different usernames could both pass the
 * check and create two admin accounts. `withSetupLock()` serialises the
 * "check then create" section, so only one attempt can win.
 */

async function testConcurrentAttempts() {
    let userCount = 0;
    let created = 0;

    const attempts = Array.from({
        length: 10,
    }, () => withSetupLock(async () => {
        // Same check as the setup handler, inside the critical section
        if (userCount !== 0) {
            throw new Error("Dockge has been initialized.");
        }

        // Simulate bcrypt + a database round-trip
        await new Promise((resolve) => setTimeout(resolve, 5));

        userCount++;
        created++;
    }));

    const results = await Promise.allSettled(attempts);
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected").length;

    assert.strictEqual(fulfilled, 1, "exactly one setup attempt may succeed");
    assert.strictEqual(rejected, 9, "every other attempt must be rejected");
    assert.strictEqual(created, 1, "only one admin account may be created");
    assert.strictEqual(userCount, 1);

    console.log("[ok] concurrent setup attempts create exactly one user");
}

async function testFailureDoesNotBlockQueue() {
    const order: string[] = [];

    await assert.rejects(
        withSetupLock(async () => {
            order.push("first");
            throw new Error("boom");
        }),
        /boom/
    );

    await withSetupLock(async () => {
        order.push("second");
    });

    assert.deepStrictEqual(order, [ "first", "second" ], "a failed attempt must not block the next one");

    console.log("[ok] a failed setup attempt does not block later ones");
}

async function main() {
    await testConcurrentAttempts();
    await testFailureDoesNotBlockQueue();
    console.log("Setup lock tests passed");
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
