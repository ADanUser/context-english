/** Explicit, all-or-nothing migration of local users/libraries. Never runs on deploy. */
import Database from "better-sqlite3";
import { resolve, join } from "node:path";
import { existsSync } from "node:fs";
import { connect, migrate, CloudStore } from "../server/postgres";
import { pathToFileURL } from "node:url";
import type { DB } from "../server/postgres";
export async function migrateLocal(db: DB, root: string) {
  if (!existsSync(join(root, "context.sqlite")))
    throw new Error("Local database not found");
  const source = new Database(join(root, "context.sqlite"), { readonly: true });
  try {
    await migrate(db);
    const users = source.prepare("SELECT * FROM users").all() as any[];
    await db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(178392012)");
      const existing = await tx.query("SELECT id FROM context_users LIMIT 1");
      if (existing.length)
        throw new Error(
          "Destination must be empty; migration stopped without overwriting users",
        );
      for (const user of users) {
        await tx.query("INSERT INTO context_users VALUES($1,$2,$3,$4)", [
          user.id,
          user.username,
          user.salt,
          user.key,
        ]);
        const path =
          user.id === "owner"
            ? join(root, "context.sqlite")
            : join(root, "users", user.id, "context.sqlite");
        if (!existsSync(path)) continue;
        const local = new Database(path, { readonly: true });
        try {
          const store = new CloudStore(tx, user.id);
          for (const e of local
            .prepare("SELECT * FROM entities")
            .all() as any[])
            await store.put({
              id: e.id,
              kind: e.kind,
              rev: e.rev,
              deleted: !!e.deleted,
              data: JSON.parse(e.data),
              updatedAt: e.updated_at,
              version: e.version ?? undefined,
            });
          for (const op of local
            .prepare("SELECT * FROM operations")
            .all() as any[])
            await tx.query("INSERT INTO context_operations VALUES($1,$2,$3)", [
              user.id,
              op.id,
              op.result,
            ]);
          await store.backup("migration");
        } finally {
          local.close();
        }
      }
    });
    return users.length;
  } finally {
    source.close();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL in a private environment file");
  const db = connect(process.env.DATABASE_URL);
  try {
    const count = await migrateLocal(
      db,
      resolve(process.env.DATA_DIR ?? "data"),
    );
    console.log(
      `Migrated ${count} accounts. Passwords preserved. Sign in again on the new domain.`,
    );
  } finally {
    await db.close();
  }
}
