import assert from "assert";
import { buildSecurityHeaders } from "../../backend/utils/security-headers";

/**
 * Tests for the security response headers.
 *
 * Dockge grants host-level power to whoever reaches the UI, so clickjacking and
 * MIME sniffing protections matter. Previously no security headers were sent.
 */

function testBaselineHeaders() {
    const headers = buildSecurityHeaders({
        isSSL: false,
        isDev: false,
    });

    assert.strictEqual(headers["X-Content-Type-Options"], "nosniff");
    assert.strictEqual(headers["X-Frame-Options"], "DENY");
    assert.strictEqual(headers["Referrer-Policy"], "same-origin");
    assert.strictEqual(headers["Cross-Origin-Opener-Policy"], "same-origin");
    assert.match(headers["Permissions-Policy"], /camera=\(\)/);

    console.log("[ok] baseline headers");
}

function testCsp() {
    const headers = buildSecurityHeaders({
        isSSL: false,
        isDev: false,
    });
    const csp = headers["Content-Security-Policy"];

    assert.ok(csp, "CSP is set in production");

    for (const directive of [
        "default-src 'self'",
        "script-src 'self'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "base-uri 'none'",
    ]) {
        assert.ok(csp.includes(directive), `CSP contains ${directive}`);
    }

    // Never allow inline/eval scripts
    assert.ok(!csp.includes("'unsafe-eval'"), "CSP must not allow eval");
    assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), "CSP must not allow inline scripts");

    // WebSocket traffic must be allowed, otherwise the UI cannot connect
    assert.ok(csp.includes("connect-src 'self' ws: wss:"), "CSP allows WebSocket");

    // The login/setup pages embed the icon through <object>
    assert.ok(csp.includes("object-src 'self'"), "CSP allows same-origin objects");

    // Inline styles are required by Bootstrap
    assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"), "CSP allows inline styles");

    console.log("[ok] content security policy");
}

function testHsts() {
    const withTls = buildSecurityHeaders({
        isSSL: true,
        isDev: false,
    });
    assert.strictEqual(withTls["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");

    const withoutTls = buildSecurityHeaders({
        isSSL: false,
        isDev: false,
    });
    assert.strictEqual(withoutTls["Strict-Transport-Security"], undefined, "no HSTS without TLS");

    console.log("[ok] HSTS only with TLS");
}

function testDevelopmentCsp() {
    const headers = buildSecurityHeaders({
        isSSL: false,
        isDev: true,
    });

    // Vite tooling needs a relaxed policy, but the other headers still apply
    assert.strictEqual(headers["Content-Security-Policy"], undefined, "no strict CSP in development");
    assert.strictEqual(headers["X-Frame-Options"], "DENY", "framing is still blocked in development");

    console.log("[ok] development keeps the other headers");
}

function main() {
    testBaselineHeaders();
    testCsp();
    testHsts();
    testDevelopmentCsp();
    console.log("Security header tests passed");
}

try {
    main();
} catch (e) {
    console.error(e);
    process.exit(1);
}
