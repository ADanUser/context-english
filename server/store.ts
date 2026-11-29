import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { randomUUID } from "node:crypto";
import { mkdirSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  stampNoteCreation,
  type Entity,
  type Operation,
  type Conflict,
  validateData,
  operationSchema,
} from "../shared/model";
import { exercises } from "../shared/scheduler";
const records = sqliteTable("entities", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  rev: integer("rev").notNull(),
  deleted: integer("deleted").notNull(),
  data: text("data").notNull(),
  updatedAt: text("updated_at").notNull(),
  version: text("version"),
});
export class Store {
  sql: Database.Database;
  orm: ReturnType<typeof drizzle>;
  dir: string;
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    const existed = existsSync(join(dir, "context.sqlite"));
    this.sql = new Database(join(dir, "context.sqlite"));
    this.sql.pragma("journal_mode = WAL");
    this.sql.pragma("foreign_keys = ON");
    const version = this.sql.pragma("user_version", { simple: true }) as number;
    if (version > 1) throw new Error("Database version newer than application");
    if (version === 0) {
      // Every existing database is snapshotted before a schema upgrade.
      if (existed) {
        const backupDir = join(dir, "backups");
        mkdirSync(backupDir, { recursive: true });
        const filename = join(
          backupDir,
          `before-migration-${Date.now()}.sqlite`,
        );
        this.sql.exec(`VACUUM INTO '${filename.replaceAll("'", "''")}'`);
      }
      this.sql.exec(
        `CREATE TABLE IF NOT EXISTS entities(id TEXT PRIMARY KEY,kind TEXT NOT NULL,rev INTEGER NOT NULL,deleted INTEGER NOT NULL,data TEXT NOT NULL,updated_at TEXT NOT NULL,version TEXT);CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY,result TEXT NOT NULL);CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY,data TEXT NOT NULL);PRAGMA user_version=1;`,
      );
    }
    this.orm = drizzle(this.sql);
  }
  all(): Entity[] {
    return this.orm
      .select()
      .from(records)
      .all()
      .map((e) => ({
        ...e,
        kind: e.kind as Entity["kind"],
        deleted: !!e.deleted,
        version: e.version ?? undefined,
        data: JSON.parse(e.data),
      }));
  }
  get(id: string): Entity | undefined {
    const e = this.orm.select().from(records).where(eq(records.id, id)).get();
    return e
      ? {
          ...e,
          kind: e.kind as Entity["kind"],
          deleted: !!e.deleted,
          version: e.version ?? undefined,
          data: JSON.parse(e.data),
        }
      : undefined;
  }
  put(e: Entity) {
    this.sql
      .prepare(
        "INSERT INTO entities VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,rev=excluded.rev,deleted=excluded.deleted,data=excluded.data,updated_at=excluded.updated_at,version=excluded.version",
      )
      .run(
        e.id,
        e.kind,
        e.rev,
        Number(e.deleted),
        JSON.stringify(e.data),
        e.updatedAt,
        e.version ?? null,
      );
  }
  push(input: Operation[]) {
    return this.sql.transaction(() => {
      const results = input.map((raw) => {
        const op = operationSchema.parse(raw);
        const prior = this.sql
          .prepare("SELECT result FROM operations WHERE id=?")
          .get(op.id) as { result: string } | undefined;
        if (prior) return JSON.parse(prior.result);
        if (op.kind === "review" && (op.deleted || op.baseRev !== 0))
          throw new Error("Review events are immutable");
        let data = op.deleted ? op.data : validateData(op.kind, op.data);
        const current = this.get(op.entityId);
        if (op.kind === "note") data = stampNoteCreation(data, current, op.at);
        if (current && current.kind !== op.kind)
          throw new Error("Entity kind cannot change");
        const proposed: Entity = {
          id: op.entityId,
          kind: op.kind,
          rev: (current?.rev ?? 0) + 1,
          deleted: op.deleted,
          data,
          updatedAt: op.at,
          version: op.id,
        };
        let conflictId: string | undefined;
        if (
          (current?.rev ?? 0) !== op.baseRev ||
          current?.version !== op.baseVersion
        ) {
          if (
            op.kind === "review" &&
            current &&
            JSON.stringify(current.data) === JSON.stringify(data)
          ) {
            /* same immutable event restored */
          } else {
            conflictId = randomUUID();
            const conflict: Conflict = {
              entityId: op.entityId,
              kind: op.kind,
              current: current ?? {
                id: op.entityId,
                kind: op.kind,
                rev: 0,
                deleted: true,
                data: null,
                updatedAt: op.at,
              },
              proposed,
              operationId: op.id,
            };
            this.put({
              id: conflictId,
              kind: "conflict",
              rev: 1,
              deleted: false,
              data: conflict,
              updatedAt: new Date().toISOString(),
            });
          }
        } else {
          this.put(proposed);
          for (const id of op.resolve ?? []) {
            const c = this.get(id);
            if (c?.kind === "conflict" && c.data.entityId === op.entityId)
              this.put({ ...c, rev: c.rev + 1, deleted: true });
          }
        }
        const result = { id: op.id, conflictId };
        this.sql
          .prepare("INSERT INTO operations VALUES(?,?)")
          .run(op.id, JSON.stringify(result));
        return result;
      });
      this.rebuild();
      return results;
    })();
  }
  rebuild() {
    this.sql.prepare("DELETE FROM schedules").run();
    const insert = this.sql.prepare("INSERT INTO schedules VALUES(?,?)");
    for (const e of exercises(this.all()))
      insert.run(e.id, JSON.stringify(e.card));
  }
  async backup(prefix = "daily") {
    const dir = join(this.dir, "backups");
    mkdirSync(dir, { recursive: true });
    const name = `${prefix}-${new Date().toISOString().replaceAll(":", "-")}.sqlite`;
    await this.sql.backup(join(dir, name));
    const files = readdirSync(dir)
      .filter((f) => f.startsWith(prefix + "-"))
      .sort()
      .reverse();
    for (const file of files.slice(14)) unlinkSync(join(dir, file));
    return name;
  }
  close() {
    this.sql.close();
  }
}
