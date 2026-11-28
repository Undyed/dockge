/**
 * Origin check for incoming Socket.IO connections.
 *
 * A browser always sends `Origin` on a WebSocket handshake, so a mismatch means
 * the page is served from another site. Server-to-server agents do not send it,
 * which is why a missing header is accepted.
 */

export interface OriginCheckResult {
    allowed: boolean;
    reason?: string;
}

/**
 * Decide whether a socket handshake may proceed
 * @param origin Value of the Origin header, if any
 * @param host Value of the Host header
 * @returns Whether the handshake is allowed, with a reason when it is not
 */
export function checkSocketOrigin(origin: string | undefined, host: string | undefined): OriginCheckResult {
    if (!origin) {
        // Not from a browser (agent connection); browsers cannot omit this header
        return {
            allowed: true,
        };
    }

    let originURL: URL;

    try {
        originURL = new URL(origin);
    } catch {
        return {
            allowed: false,
            reason: `Invalid origin url (${origin})`,
        };
    }

    if (host !== originURL.host) {
        return {
            allowed: false,
            reason: `Origin (${origin}) does not match host (${host})`,
        };
    }

    return {
        allowed: true,
    };
}
