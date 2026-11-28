import { db } from "../db/knex";
import { decryptAgentPassword, encryptAgentPassword } from "../agent-credentials";

export interface AgentRow {
    id?: number;
    url: string;
    username: string;
    password: string;
}

export class AgentRepo {
    /**
     * List agents with decrypted passwords.
     *
     * Passwords are stored encrypted (AES-256-GCM); only this method returns
     * them in clear text, because it is the only place that actually uses them.
     */
    static async list(): Promise<AgentRow[]> {
        const rows = await db("agent").select("id", "url", "username", "password") as AgentRow[];

        for (const row of rows) {
            row.password = await decryptAgentPassword(row.password);
        }

        return rows;
    }

    static async getByUrl(url: string): Promise<AgentRow | undefined> {
        const row = await db("agent").where({ url }).first();
        return row as AgentRow | undefined;
    }

    static async create(url: string, username: string, password: string): Promise<AgentRow> {
        await db("agent").insert({ url,
            username,
            password: await encryptAgentPassword(password) });
        const row = await this.getByUrl(url);
        if (!row) {
            throw new Error("Failed to insert agent");
        }
        // The caller expects the plaintext password, the stored one is encrypted
        row.password = password;
        return row;
    }

    static async removeByUrl(url: string): Promise<number> {
        const res = await db("agent").where({ url }).del();
        return res as number;
    }
}
