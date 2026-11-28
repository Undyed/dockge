import fs from "fs";
import path from "path";
import assert from "assert";
import jwt from "jsonwebtoken";
import { Database } from "../../backend/database";
import { DockgeServer } from "../../backend/dockge-server";
import { User } from "../../backend/models/user";
import { UserRepo } from "../../backend/repositories/user-repo";
import type { JWTDecoded } from "../../backend/util-server";

/**
 * Tests for session revocation (JWT expiry + logout / password change).
 *
 * Before this fix, tokens were signed without `exp` and could never be
 * revoked: logging out only removed the copy in the browser storage, so any
 * leaked token stayed valid forever.
 */

const JWT_SECRET = "test-jwt-secret";
const USERNAME = "admin";
const PASSWORD = "hashed-password";

type DecodedToken = JWTDecoded & { exp?: number };

async function main() {
    const tmpDir = path.join(process.cwd(), "tmp", "jwt-tests-" + Date.now());
    fs.mkdirSync(tmpDir, { recursive: true });

    fs.writeFileSync(
        path.join(tmpDir, "db-config.json"),
        JSON.stringify({
            type: "sqlite",
        }, null, 4)
    );

    const server = {
        config: {
            dataDir: tmpDir,
            stacksDir: tmpDir,
        }
    } as unknown as DockgeServer;

    await Database.init(server);

    try {
        await UserRepo.create(USERNAME, PASSWORD);

        await testTokenCarriesExpiryAndVersion();
        await testLogoutRevokesToken();
        await testPasswordResetRevokesToken();
        await testLegacyTokenWithoutVersionIsRejected();
        await testExpiredTokenIsRejected();
        await testWrongSecretIsRejected();

        console.log("JWT revocation tests passed");
    } finally {
        await Database.close();
        fs.rmSync(tmpDir, {
            recursive: true,
            force: true,
        });
    }
}

async function getUser(): Promise<User> {
    const row = await UserRepo.getByUsernameActive(USERNAME);
    assert.ok(row, "user should exist");
    return row as unknown as User;
}

function decode(token: string, secret: string = JWT_SECRET): DecodedToken {
    return jwt.verify(token, secret) as DecodedToken;
}

function requireExpiry(decoded: DecodedToken): number {
    const exp = decoded.exp;
    if (typeof exp !== "number") {
        assert.fail("token must contain an expiry (exp) claim");
    }
    return exp;
}

async function testTokenCarriesExpiryAndVersion() {
    const user = await getUser();

    assert.strictEqual(user.jwt_version, 0, "new user should start at jwt_version 0");

    const token = User.createJWT(user, JWT_SECRET);
    const decoded = decode(token);

    const exp = requireExpiry(decoded);
    assert.ok(exp > Date.now() / 1000, "token must expire in the future");
    assert.strictEqual(decoded.v, 0, "token must carry the current jwt_version");

    const expectedExpiry = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
    assert.ok(Math.abs(exp - expectedExpiry) < 120, "token lifetime should be 7 days");

    assert.doesNotThrow(() => User.assertTokenBelongsToUser(decoded, user), "fresh token should be accepted");

    console.log("[ok] token contains exp + jwt_version and is accepted");
}

async function testLogoutRevokesToken() {
    const user = await getUser();
    const token = User.createJWT(user, JWT_SECRET);

    // This is what the logout handler does
    await UserRepo.bumpJwtVersion(user.id);

    const afterLogout = await getUser();
    assert.strictEqual(afterLogout.jwt_version, 1, "logout should bump jwt_version");

    assert.throws(
        () => User.assertTokenBelongsToUser(decode(token), afterLogout),
        /revoked/,
        "token issued before logout must be rejected"
    );

    // A token issued after the logout works again
    const freshToken = User.createJWT(afterLogout, JWT_SECRET);
    assert.doesNotThrow(() => User.assertTokenBelongsToUser(decode(freshToken), afterLogout));

    console.log("[ok] logout revokes previously issued tokens");
}

async function testPasswordResetRevokesToken() {
    const user = await getUser();
    const previousVersion = user.jwt_version ?? 0;
    const tokenBefore = User.createJWT(user, JWT_SECRET);

    await User.resetPassword(user.id, "new-hashed-password");

    const afterReset = await getUser();
    assert.strictEqual(afterReset.jwt_version, previousVersion + 1, "password reset should bump jwt_version");

    assert.throws(
        () => User.assertTokenBelongsToUser(decode(tokenBefore), afterReset),
        /password change|revoked/,
        "token issued before a password reset must be rejected"
    );

    console.log("[ok] password reset revokes previously issued tokens");

    // Restore the original password hash for the remaining tests
    await UserRepo.updatePasswordById(user.id, PASSWORD);
}

async function testLegacyTokenWithoutVersionIsRejected() {
    const user = await getUser();
    const current = decode(User.createJWT(user, JWT_SECRET));

    // Tokens issued before this fix had neither `v` nor `exp`
    const legacyToken = jwt.sign({
        username: user.username,
        h: current.h,
    }, JWT_SECRET);

    const decoded = decode(legacyToken);
    assert.strictEqual(decoded.v, undefined, "legacy token has no v claim");
    assert.strictEqual(decoded.exp, undefined, "legacy token has no exp claim");

    assert.throws(
        () => User.assertTokenBelongsToUser(decoded, user),
        /revoked/,
        "legacy non-expiring token must be rejected"
    );

    console.log("[ok] legacy token without version/expiry is rejected");
}

async function testExpiredTokenIsRejected() {
    const user = await getUser();
    const current = decode(User.createJWT(user, JWT_SECRET));

    const expiredToken = jwt.sign({
        username: user.username,
        h: current.h,
        v: user.jwt_version ?? 0,
    }, JWT_SECRET, {
        expiresIn: -10,
    });

    assert.throws(() => decode(expiredToken), /expired/, "expired token must fail jwt.verify");

    console.log("[ok] expired token is rejected by jwt.verify");
}

async function testWrongSecretIsRejected() {
    const user = await getUser();
    const token = User.createJWT(user, JWT_SECRET);

    assert.throws(
        () => decode(token, "another-secret"),
        /invalid signature/,
        "token signed with another secret must be rejected"
    );

    console.log("[ok] token signed with a different secret is rejected");
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
