import jwt from "jsonwebtoken";
import { UserRepo } from "../repositories/user-repo";
import { generatePasswordHash, shake256, SHAKE256_LENGTH } from "../password-hash";
import type { JWTDecoded } from "../util-server";

/**
 * Lifetime of an issued JWT.
 *
 * Tokens can also be revoked earlier than this: they carry the user's
 * `jwt_version`, which is bumped on logout and on password change.
 */
export const JWT_EXPIRES_IN = "7d";

export class User {
    id!: number;
    username!: string;
    password!: string;
    twofa_status?: number;
    twofa_secret?: string;
    twofa_last_token?: string;
    jwt_version?: number;
    /**
     * Reset user password
     * Fix #1510, as in the context reset-password.js, there is no auto model mapping. Call this static function instead.
     * @param {number} userID ID of user to update
     * @param {string} newPassword Users new password
     * @returns {Promise<void>}
     */
    static async resetPassword(userID : number, newPassword : string) {
        await UserRepo.updatePasswordById(userID, generatePasswordHash(newPassword));
        // Any token issued with the old password must stop working
        await UserRepo.bumpJwtVersion(userID);
    }

    /**
     * Reset this users password
     * @param {string} newPassword
     * @returns {Promise<void>}
     */
    async resetPassword(newPassword : string) {
        await User.resetPassword(this.id, newPassword);
        this.password = newPassword;
    }

    /**
     * Create a new JWT for a user
     * @param {User} user The User to create a JsonWebToken for
     * @param {string} jwtSecret The key used to sign the JsonWebToken
     * @returns {string} the JsonWebToken as a string
     */
    static createJWT(user : User, jwtSecret : string) {
        return jwt.sign({
            username: user.username,
            h: shake256(user.password, SHAKE256_LENGTH),
            v: user.jwt_version ?? 0,
        }, jwtSecret, {
            expiresIn: JWT_EXPIRES_IN,
        });
    }

    /**
     * Check that a decoded token still matches the current state of the user.
     *
     * `jwt.verify()` only proves the signature and the expiry; it cannot know
     * that the user logged out or changed the password in the meantime.
     * @param {JWTDecoded} decoded Payload of a signature-verified token
     * @param {User} user The user the token claims to belong to
     * @throws {Error} The token was issued before a password change or a logout
     * @returns {void}
     */
    static assertTokenBelongsToUser(decoded : JWTDecoded, user : User) {
        if (decoded.h !== shake256(user.password, SHAKE256_LENGTH)) {
            throw new Error("The token is invalid due to password change or old token");
        }

        // Tokens issued before this field existed have no `v`, they are rejected
        // on purpose so that non-expiring legacy tokens cannot be reused.
        if (typeof decoded.v !== "number" || decoded.v !== (user.jwt_version ?? 0)) {
            throw new Error("The token has been revoked");
        }
    }

}

export default User;
