/**
 * Guards for configurations that silently hand admin access to anyone who can
 * reach the port.
 *
 * `disableAuth` is a supported option, but combined with the default bind
 * address (all interfaces) any visitor becomes an admin. That combination is
 * refused unless the operator acknowledges it explicitly.
 */

const LOOPBACK_HOSTNAMES = [ "127.0.0.1", "::1", "localhost" ];

export interface DisableAuthDecision {
    /** Whether Dockge must refuse to start */
    block: boolean;
    /** Message to log as warning or error */
    message: string;
}

/**
 * Decide what to do about the `disableAuth` setting for this bind address.
 * @param params.disableAuth Whether authentication is disabled
 * @param params.hostname Configured bind hostname, undefined means all interfaces
 * @param params.allowInsecure Whether the operator set DOCKGE_INSECURE_DISABLE_AUTH
 * @returns null when authentication is enabled, otherwise the decision
 */
export function evaluateDisableAuth(params: {
    disableAuth: boolean;
    hostname: string | undefined;
    allowInsecure: boolean;
}): DisableAuthDecision | null {
    if (!params.disableAuth) {
        return null;
    }

    const hostname = params.hostname?.trim().toLowerCase();
    const isLoopback = hostname !== undefined && LOOPBACK_HOSTNAMES.includes(hostname);
    const bindDescription = hostname ?? "all interfaces";

    if (isLoopback) {
        return {
            block: false,
            message: "disableAuth is enabled, but Dockge only listens on loopback. Anyone with local access is an admin.",
        };
    }

    if (params.allowInsecure) {
        return {
            block: false,
            message: `disableAuth is enabled on ${bindDescription} and was explicitly allowed by DOCKGE_INSECURE_DISABLE_AUTH=true. Anyone who can reach this port is an admin.`,
        };
    }

    return {
        block: true,
        message: "Refusing to start: disableAuth is enabled while Dockge listens on " + bindDescription + ". "
            + "Anyone who can reach this port would become an admin. "
            + "Set DOCKGE_INSECURE_DISABLE_AUTH=true to accept that risk, "
            + "or re-enable authentication, or bind to 127.0.0.1.",
    };
}
