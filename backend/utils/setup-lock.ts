/**
 * Serialises first-run setup attempts.
 *
 * The old flow did `getCount() === 0` and then `create()` as two separate
 * database round-trips, so two concurrent requests with *different* usernames
 * could both pass the check and create two admin accounts.
 *
 * Dockge runs as a single process that owns the database, so an in-process
 * queue is enough to make "check then create" atomic. The count is still
 * re-checked inside the critical section, which is what actually protects
 * against the race.
 */

let queue: Promise<unknown> = Promise.resolve();

/**
 * Run a task exclusively, one at a time, in call order.
 *
 * A rejected task does not block the tasks queued after it.
 * @param task The task to run
 * @returns The result of the task
 */
export function withSetupLock<T>(task: () => Promise<T>): Promise<T> {
    // `task` is used as both handlers so that a previous failure is ignored
    const result = queue.then(task, task);

    // Keep the chain alive even when the task rejects
    queue = result.then(() => undefined, () => undefined);

    return result;
}
