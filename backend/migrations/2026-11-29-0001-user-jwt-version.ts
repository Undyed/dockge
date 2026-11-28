import { Knex } from "knex";

export async function up(knex: Knex): Promise<void> {
    // Bumped whenever all previously issued JWTs must stop working
    // (logout, password change/reset).
    return knex.schema.alterTable("user", (table) => {
        table.integer("jwt_version").notNullable().defaultTo(0);
    });
}

export async function down(knex: Knex): Promise<void> {
    return knex.schema.alterTable("user", (table) => {
        table.dropColumn("jwt_version");
    });
}
