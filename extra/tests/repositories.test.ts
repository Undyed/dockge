import fs from "fs";
import path from "path";
import assert from "assert";
import { Database } from "../../backend/database";
import { DockgeServer } from "../../backend/dockge-server";
import { SettingRepo } from "../../backend/repositories/setting-repo";
import { UserRepo } from "../../backend/repositories/user-repo";
import { AgentRepo } from "../../backend/repositories/agent-repo";
import { db } from "../../backend/db/knex";

async function main() {
    const tmpDir = path.join(process.cwd(), "tmp", "repo-tests-" + Date.now());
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
        await testSettings();
        await testUsers();
        await testAgents();
        console.log("Repository tests passed");
    } finally {
        await Database.close();
        fs.rmSync(tmpDir, {
            recursive: true,
            force: true,
        });
    }
}

async function testSettings() {
    await SettingRepo.set("jwtSecret", "secret", null);
    const val = await SettingRepo.getValueByKey("jwtSecret");
    assert.strictEqual(val, JSON.stringify("secret"), "jwtSecret should be stored as JSON string");

    await SettingRepo.set("theme", "dark", "appearance");
    await SettingRepo.set("language", "en", "appearance");
    const rows = await SettingRepo.listByType("appearance");
    assert.ok(rows.length >= 2, "appearance settings should have at least 2 entries");
}

async function testUsers() {
    const initialCount = await UserRepo.getCount();
    assert.strictEqual(initialCount, 0, "initial user count should be 0");

    await UserRepo.create("admin", "hashed");
    const count = await UserRepo.getCount();
    assert.strictEqual(count, 1, "user count should be 1 after create");

    const user = await UserRepo.getFirstUser();
    assert.ok(user && user.username === "admin", "first user should be admin");

    if (user) {
        await UserRepo.updatePasswordById(user.id, "hashed2");
        const updated = await UserRepo.getByIdActive(user.id);
        assert.ok(updated && updated.password === "hashed2", "password should be updated");

        await UserRepo.updateTwofaLastToken(user.id, "123456");
        const updated2 = await UserRepo.getByIdActive(user.id);
        assert.ok(updated2 && updated2.twofa_last_token === "123456", "twofa_last_token should be updated");

        // 2FA secret and status are written together, in a single statement
        await UserRepo.enableTwofa(user.id, "SECRET234567");
        const enabled = await UserRepo.getByIdActive(user.id);
        assert.ok(enabled, "user should still exist");
        assert.strictEqual(enabled.twofa_status, 1, "2FA should be enabled");
        assert.strictEqual(enabled.twofa_secret, "SECRET234567", "secret should be stored");
        assert.ok(!enabled.twofa_last_token, "last token should be cleared when enabling");

        await UserRepo.clearTwofa(user.id);
        const cleared = await UserRepo.getByIdActive(user.id);
        assert.ok(cleared, "user should still exist");
        assert.strictEqual(cleared.twofa_status, 0, "2FA should be disabled");
        assert.ok(!cleared.twofa_secret, "secret should be removed");
        assert.ok(!cleared.twofa_last_token, "last token should be cleared");
    }
}

async function testAgents() {
    const agent = await AgentRepo.create("http://127.0.0.1:5001", "u", "p");
    assert.ok(agent.url.includes("127.0.0.1"), "agent url should match");
    assert.strictEqual(agent.password, "p", "create() should return the plaintext password");

    const list = await AgentRepo.list();
    assert.ok(list.length >= 1, "agent list should contain created agent");
    assert.strictEqual(list[0].password, "p", "list() should decrypt the password");

    // The stored value must not be plaintext
    const stored = await db("agent").where({ url: "http://127.0.0.1:5001" }).first() as { password: string } | undefined;
    assert.ok(stored, "agent row should exist");
    assert.ok(stored.password.startsWith("enc:v1:"), "agent password must be stored encrypted");

    await AgentRepo.removeByUrl("http://127.0.0.1:5001");
    const list2 = await AgentRepo.list();
    assert.ok(list2.length === 0, "agent list should be empty after removal");
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
