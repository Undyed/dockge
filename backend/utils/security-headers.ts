/**
 * Security response headers for the Dockge web UI.
 *
 * The frontend is a single-page app served from the same origin, and all of the
 * API traffic goes over Socket.IO, so a strict Content-Security-Policy is
 * feasible. `style-src 'unsafe-inline'` is required by Bootstrap and by the
 * inline styles used in components; scripts must never need it.
 */

export interface SecurityHeaderOptions {
    /** Whether the server runs behind TLS (enables HSTS) */
    isSSL: boolean;
    /** Development mode keeps the CSP relaxed for the Vite tooling */
    isDev: boolean;
}

/**
 * Build the headers to apply to every HTTP response
 * @param options Server context
 * @returns Header name/value pairs
 */
export function buildSecurityHeaders(options: SecurityHeaderOptions): Record<string, string> {
    const headers: Record<string, string> = {
        "X-Content-Type-Options": "nosniff",
        // The UI must never be framed, otherwise an attacker could clickjack an admin
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "same-origin",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    };

    if (options.isSSL) {
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
    }

    if (!options.isDev) {
        headers["Content-Security-Policy"] = [
            "default-src 'self'",
            // Agent icons and QR codes are rendered from data/blob URLs
            "img-src 'self' data: blob:",
            // Bootstrap and component styles rely on inline styles
            "style-src 'self' 'unsafe-inline'",
            "script-src 'self'",
            // Socket.IO upgrades to ws/wss on the same origin
            "connect-src 'self' ws: wss:",
            "font-src 'self' data:",
            // The login/setup pages embed the icon through <object>
            "object-src 'self'",
            "base-uri 'none'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ].join("; ");
    }

    return headers;
}
