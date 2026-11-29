// @ts-ignore
import composerize from "composerize";
import { SocketHandler } from "../socket-handler.js";
import { DockgeServer } from "../dockge-server";
import { log } from "../log";
import { UserRepo } from "../repositories/user-repo";
import {
    loginIpRateLimiter,
    loginTransportRateLimiter,
    loginUserRateLimiter,
    setupRateLimiter,
    tokenLoginRateLimiter,
    twoFaIpRateLimiter,
    twoFaUserRateLimiter
} from "../rate-limiter";
import type { KumaRateLimiterCallback } from "../rate-limiter";
import { DUMMY_PASSWORD_HASH, generatePasswordHash, needRehashPassword, verifyPassword } from "../password-hash";
import { withSetupLock } from "../utils/setup-lock";
import { generateSecret, keyUri, verifyTotp } from "../utils/totp";
import { User } from "../models/user";
import {
    callbackError,
    callbackResult,
    checkLogin,
    DockgeSocket,
    doubleCheckPassword,
    JWTDecoded,
    ValidationError
} from "../util-server";
import { passwordStrength } from "check-password-strength";
import jwt from "jsonwebtoken";
import { Settings } from "../settings";

export class MainSocketHandler extends SocketHandler {
    create(socket : DockgeSocket, server : DockgeServer) {

        /**
         * Backstop limit for unauthenticated endpoints, keyed on the TCP peer.
         *
         * The per-IP limiters use `server.getClientIP()`, which trusts
         * X-Forwarded-For when trustProxy is enabled. Rotating that header would
         * hand an attacker a fresh bucket per request, so this unspoofable limit
         * caps the total work (bcrypt) a single peer can trigger.
         * @param callback Called with an error object when the limit is exceeded
         * @returns Whether the request may proceed
         */
        const passTransportLimit = async (callback : unknown) : Promise<boolean> => {
            const transportIP = server.getTransportIP(socket);
            const allowed = await loginTransportRateLimiter.pass(transportIP, callback as KumaRateLimiterCallback);

            if (!allowed) {
                log.warn("auth", `Too many attempts from transport address ${transportIP}`);
            }

            return allowed;
        };

        // ***************************
        // Public Socket API
        // ***************************

        // Setup
        // Public by design (there is no user yet), so it is gated by:
        //   1. a one-time setup token, printed to the server log or provided via
        //      DOCKGE_SETUP_TOKEN, so a remote visitor cannot claim the instance
        //   2. a rate limiter, because this handler runs bcrypt
        //   3. an atomic "check then create", which closes the race that allowed
        //      two concurrent requests to create two admin accounts
        socket.on("setup", async (username, password, token, callback) => {
            const clientIP = await server.getClientIP(socket);

            try {
                if (!await passTransportLimit(callback)) {
                    return;
                }

                if (!await setupRateLimiter.pass(callback)) {
                    log.warn("auth", `Too many setup attempts. IP=${clientIP}`);
                    return;
                }

                if (typeof username !== "string" || username.trim() === "") {
                    throw new ValidationError("Invalid username");
                }

                if (typeof password !== "string") {
                    throw new ValidationError("Invalid password");
                }

                if (passwordStrength(password).value === "Too weak") {
                    throw new Error("Password is too weak. It should contain alphabetic and numeric characters. It must be at least 6 characters in length.");
                }

                // Reject before the expensive hash and before touching the database
                server.checkSetupToken(token);

                const passwordHash = generatePasswordHash(password);

                await withSetupLock(async () => {
                    // Authoritative check, inside the critical section
                    if ((await UserRepo.getCount()) !== 0) {
                        throw new Error("Dockge has been initialized. If you want to run setup again, please delete the database.");
                    }

                    await UserRepo.create(username, passwordHash);
                });

                server.completeSetup();

                log.info("auth", `Admin user "${username}" created. IP=${clientIP}`);

                callback({
                    ok: true,
                    msg: "successAdded",
                    msgi18n: true,
                });

            } catch (e) {
                if (e instanceof Error) {
                    log.warn("auth", `Setup rejected: ${e.message}. IP=${clientIP}`);
                    callback({
                        ok: false,
                        msg: e.message,
                    });
                }
            }
        });

        // Login by token
        socket.on("loginByToken", async (token, callback) => {
            const clientIP = await server.getClientIP(socket);

            log.info("auth", `Login by token. IP=${clientIP}`);

            // This event was previously not rate limited at all
            if (!await passTransportLimit(callback)) {
                return;
            }

            if (!await tokenLoginRateLimiter.pass(clientIP, callback)) {
                log.warn("auth", `Too many token logins from IP ${clientIP}`);
                return;
            }

            try {
                const decoded = jwt.verify(token, server.jwtSecret) as JWTDecoded;

                log.info("auth", "Username from JWT: " + decoded.username);

                const user = await UserRepo.getByUsernameActive(decoded.username) as unknown as User;

                if (user) {
                    // Check that the token still belongs to the current user state
                    // (not revoked by a logout, not issued before a password change)
                    User.assertTokenBelongsToUser(decoded, user);

                    log.debug("auth", "afterLogin");
                    await server.afterLogin(socket, user);
                    log.debug("auth", "afterLogin ok");

                    log.info("auth", `Successfully logged in user ${decoded.username}. IP=${clientIP}`);

                    callback({
                        ok: true,
                    });
                } else {

                    log.info("auth", `Inactive or deleted user ${decoded.username}. IP=${clientIP}`);

                    callback({
                        ok: false,
                        msg: "authUserInactiveOrDeleted",
                        msgi18n: true,
                    });
                }
            } catch (error) {
                if (!(error instanceof Error)) {
                    console.error("Unknown error:", error);
                    return;
                }
                log.error("auth", `Invalid token. IP=${clientIP}`);
                if (error.message) {
                    log.error("auth", error.message + ` IP=${clientIP}`);
                }
                callback({
                    ok: false,
                    msg: "authInvalidToken",
                    msgi18n: true,
                });
            }

        });

        // Login
        socket.on("login", async (data, callback) => {
            const clientIP = await server.getClientIP(socket);

            log.info("auth", `Login by username + password. IP=${clientIP}`);

            // Checking
            if (typeof callback !== "function") {
                return;
            }

            if (!data) {
                return;
            }

            // Backstop first: it cannot be bypassed with headers
            if (!await passTransportLimit(callback)) {
                return;
            }

            // Rate limit per client and per account, so that one client can
            // neither lock everybody out nor brute force a single account freely
            if (!await loginIpRateLimiter.pass(clientIP, callback)) {
                log.warn("auth", `Too many login attempts from IP ${clientIP}`);
                return;
            }

            if (typeof data.username === "string" && !await loginUserRateLimiter.pass(data.username, callback)) {
                log.warn("auth", `Too many login attempts for user ${data.username}. IP=${clientIP}`);
                return;
            }

            const user = await this.login(data.username, data.password);

            if (user) {
                if (user.twofa_status === 1) {
                    if (!data.token) {
                        log.info("auth", `2FA token required for user ${data.username}. IP=${clientIP}`);

                        callback({
                            tokenRequired: true,
                        });
                        return;
                    }

                    if (!await passTransportLimit(callback)) {
                        return;
                    }

                    if (!await twoFaIpRateLimiter.pass(clientIP, callback)) {
                        log.warn("auth", `Too many 2FA attempts from IP ${clientIP}`);
                        return;
                    }

                    if (!await twoFaUserRateLimiter.pass(data.username, callback)) {
                        log.warn("auth", `Too many 2FA attempts for user ${data.username}. IP=${clientIP}`);
                        return;
                    }

                    // Reject reused codes as well: a TOTP code stays valid for a
                    // whole time step, so replaying it must not work.
                    if (user.twofa_last_token === data.token || !verifyTotp(user.twofa_secret, data.token)) {
                        log.warn("auth", `Invalid token provided for user ${data.username}. IP=${clientIP}`);

                        callback({
                            ok: false,
                            msg: "authInvalidToken",
                            msgi18n: true,
                        });
                        return;
                    }

                    await server.afterLogin(socket, user);
                    await UserRepo.updateTwofaLastToken(user.id, data.token);

                    log.info("auth", `Successfully logged in user ${data.username} (2FA). IP=${clientIP}`);

                    callback({
                        ok: true,
                        token: User.createJWT(user, server.jwtSecret),
                    });
                    return;
                }

                await server.afterLogin(socket, user);

                log.info("auth", `Successfully logged in user ${data.username}. IP=${clientIP}`);

                callback({
                    ok: true,
                    token: User.createJWT(user, server.jwtSecret),
                });
            } else {

                log.warn("auth", `Incorrect username or password for user ${data.username}. IP=${clientIP}`);

                callback({
                    ok: false,
                    msg: "authIncorrectCreds",
                    msgi18n: true,
                });
            }

        });

        // Logout
        // Bumps the token version so that every token issued so far stops
        // working, then detaches this socket and kicks the other devices.
        socket.on("logout", async (callback) => {
            try {
                checkLogin(socket);

                const userID = socket.userID;

                await UserRepo.bumpJwtVersion(userID);

                // This socket must not stay authenticated after logging out
                (socket as { userID?: number }).userID = undefined;

                log.info("auth", `User ${userID} logged out, all issued tokens revoked`);

                callbackResult({
                    ok: true,
                }, callback);

                // Other devices are still authenticated by their live socket,
                // so they have to be disconnected as well.
                server.disconnectAllSocketClients(userID, socket.id);

            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Change Password
        socket.on("changePassword", async (password, callback) => {
            try {
                checkLogin(socket);

                if (! password.newPassword) {
                    throw new Error("Invalid new password");
                }

                if (passwordStrength(password.newPassword).value === "Too weak") {
                    throw new Error("Password is too weak. It should contain alphabetic and numeric characters. It must be at least 6 characters in length.");
                }

                let user = await doubleCheckPassword(socket, password.currentPassword);
                await user.resetPassword(password.newPassword);

                server.disconnectAllSocketClients(user.id, socket.id);

                callback({
                    ok: true,
                    msg: "Password has been updated successfully.",
                });

            } catch (e) {
                if (e instanceof Error) {
                    callback({
                        ok: false,
                        msg: e.message,
                    });
                }
            }
        });

        // ***************************
        // Two-factor authentication
        // ***************************

        socket.on("twoFAStatus", async (callback) => {
            try {
                checkLogin(socket);
                const row = await UserRepo.getByIdActive(socket.userID);

                callbackResult({
                    ok: true,
                    status: row?.twofa_status === 1,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Generate a pending secret and return the otpauth URI.
        //
        // The secret is kept on the socket and only written to the database by
        // save2FA() after a code has been verified. Writing it here would mean an
        // abandoned enrolment replaces the secret of an already enabled account,
        // locking the user out with an authenticator that no longer matches.
        socket.on("prepare2FA", async (currentPassword, callback) => {
            try {
                checkLogin(socket);
                const user = await doubleCheckPassword(socket, currentPassword);

                const secret = generateSecret();
                socket.pendingTwofaSecret = secret;
                socket.twofaVerified = false;

                log.info("auth", `2FA secret generated for user ${user.username}`);

                callbackResult({
                    ok: true,
                    uri: keyUri("Dockge", user.username, secret),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Check a code against the pending secret
        socket.on("verifyToken", async (token, currentPassword, callback) => {
            try {
                checkLogin(socket);
                await doubleCheckPassword(socket, currentPassword);

                if (!socket.pendingTwofaSecret) {
                    throw new ValidationError("Please prepare 2FA first");
                }

                const valid = verifyTotp(socket.pendingTwofaSecret, token);

                socket.twofaVerified = valid;

                callbackResult({
                    ok: true,
                    valid,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Enable 2FA. Requires that a code was verified on this socket, otherwise
        // a broken/unscanned secret could be activated and lock the user out.
        socket.on("save2FA", async (currentPassword, callback) => {
            try {
                checkLogin(socket);
                const user = await doubleCheckPassword(socket, currentPassword);

                if (!socket.pendingTwofaSecret) {
                    throw new ValidationError("Please prepare 2FA first");
                }

                if (!socket.twofaVerified) {
                    throw new ValidationError("Please verify a token before enabling 2FA");
                }

                await UserRepo.enableTwofa(user.id, socket.pendingTwofaSecret);

                socket.pendingTwofaSecret = undefined;
                socket.twofaVerified = false;

                log.info("auth", `2FA enabled for user ${user.username}`);

                callbackResult({
                    ok: true,
                    msg: "2FA has been enabled",
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("disable2FA", async (currentPassword, callback) => {
            try {
                checkLogin(socket);
                const user = await doubleCheckPassword(socket, currentPassword);

                await UserRepo.clearTwofa(user.id);

                socket.pendingTwofaSecret = undefined;
                socket.twofaVerified = false;

                log.info("auth", `2FA disabled for user ${user.username}`);

                callbackResult({
                    ok: true,
                    msg: "2FA has been disabled",
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("getSettings", async (callback) => {
            try {
                checkLogin(socket);
                const data = await Settings.getSettings("general");

                callback({
                    ok: true,
                    data: data,
                });

            } catch (e) {
                if (e instanceof Error) {
                    callback({
                        ok: false,
                        msg: e.message,
                    });
                }
            }
        });

        socket.on("setSettings", async (data, currentPassword, callback) => {
            try {
                checkLogin(socket);

                // If currently is disabled auth, don't need to check
                // Disabled Auth + Want to Disable Auth => No Check
                // Disabled Auth + Want to Enable Auth => No Check
                // Enabled Auth + Want to Disable Auth => Check!!
                // Enabled Auth + Want to Enable Auth => No Check
                const currentDisabledAuth = await Settings.get("disableAuth");
                if (!currentDisabledAuth && data.disableAuth) {
                    await doubleCheckPassword(socket, currentPassword);
                }

                await Settings.setSettings("general", data);

                callback({
                    ok: true,
                    msg: "Saved"
                });

                server.sendInfo(socket);

            } catch (e) {
                if (e instanceof Error) {
                    callback({
                        ok: false,
                        msg: e.message,
                    });
                }
            }
        });

        // Disconnect all other socket clients of the user
        socket.on("disconnectOtherSocketClients", async () => {
            try {
                checkLogin(socket);
                server.disconnectAllSocketClients(socket.userID, socket.id);
            } catch (e) {
                if (e instanceof Error) {
                    log.warn("disconnectOtherSocketClients", e.message);
                }
            }
        });

        // composerize
        socket.on("composerize", async (dockerRunCommand : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(dockerRunCommand) !== "string") {
                    throw new ValidationError("dockerRunCommand must be a string");
                }

                // Option: 'latest' | 'v2x' | 'v3x'
                let composeTemplate = composerize(dockerRunCommand, "", "latest");

                // Remove the first line "name: <your project name>"
                composeTemplate = composeTemplate.split("\n").slice(1).join("\n");

                callback({
                    ok: true,
                    composeTemplate,
                });
            } catch (e) {
                callbackError(e, callback);
            }
        });
    }

    async login(username : string, password : string) : Promise<User | null> {
        if (typeof username !== "string" || typeof password !== "string") {
            return null;
        }

        const userRow = await UserRepo.getByUsernameActive(username);
        const user = userRow as unknown as User;

        if (!user) {
            // Compare against a dummy hash so that a non-existent account costs
            // the same as a wrong password; otherwise response time reveals
            // which usernames exist.
            verifyPassword(password, DUMMY_PASSWORD_HASH);
            return null;
        }

        if (verifyPassword(password, user.password)) {
            // Upgrade the hash to bcrypt
            if (needRehashPassword(user.password)) {
                await UserRepo.updatePasswordById(user.id, generatePasswordHash(password));
            }
            return user;
        }

        return null;
    }
}
