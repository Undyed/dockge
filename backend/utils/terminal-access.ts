/**
 * Terminal names embed the Dockge endpoint they belong to, e.g.
 * `compose-<endpoint>-<stack>`. Handlers used to accept any name they were given,
 * so a socket could read from or write into a terminal created for a different
 * endpoint by guessing its name.
 *
 * `endpoint` is an empty string for a direct (non-agent) connection.
 */

/**
 * Terminal names that are not scoped to an endpoint
 */
export const GLOBAL_TERMINAL_NAMES = [ "console" ];

/**
 * Prefixes used by the helpers in common/util-common.ts
 */
export const TERMINAL_PREFIXES = [
    "compose-",
    "combined-",
    "container-",
    "container-exec-",
];

/**
 * Whether a terminal name may be used by a socket connected to `endpoint`
 * @param endpoint The socket's endpoint (empty string for direct connections)
 * @param terminalName Terminal name to check
 * @returns Whether the terminal belongs to that endpoint
 */
export function isTerminalOwnedBy(endpoint: string, terminalName: string): boolean {
    if (typeof terminalName !== "string" || terminalName === "") {
        return false;
    }

    if (GLOBAL_TERMINAL_NAMES.includes(terminalName)) {
        return true;
    }

    // The trailing separator matters: `compose-evilhost:5001-x` must not be
    // accepted for endpoint `host:5001`.
    return TERMINAL_PREFIXES.some((prefix) => terminalName.startsWith(prefix + endpoint + "-"));
}
