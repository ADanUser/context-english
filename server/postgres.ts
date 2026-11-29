import postgres from "postgres";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import {
  stampNoteCreation,
  noteCreatedAt,
  type Entity,
  type Operation,
  type Conflict,
  operationSchema,
  validateData,
} from "../shared/model.js";
import { exercises } from "../shared/scheduler.js";
export interface DB {
  query(text: string, values?: any[]): Promise<any[]>;
  transaction<T>(fn: (db: DB) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export function connect(url: string): DB {
  const sql = postgres(url, {
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false,
  });
  const wrap = (s: any): DB => ({
    query: async (q, v = []) => Array.from(await s.unsafe(q, v)),
    transaction: (fn) => s.begin((t: any) => fn(wrap(t))) as Promise<any>,
    close: () => sql.end(),
  });
  return wrap(sql);
}
export async function migrate(db: DB) {
  await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(178392011)");
    await tx.query(`CREATE TABLE IF NOT EXISTS context_users(id text PRIMARY KEY,username text UNIQUE NOT NULL,salt text NOT NULL,key text NOT NULL);
 CREATE TABLE IF NOT EXISTS context_sessions(token text PRIMARY KEY,user_id text NOT NULL REFERENCES context_users(id),expires bigint NOT NULL);
 CREATE TABLE IF NOT EXISTS context_entities(user_id text NOT NULL REFERENCES context_users(id),id text NOT NULL,kind text NOT NULL,rev integer NOT NULL,deleted boolean NOT NULL,data jsonb NOT NULL,updated_at text NOT NULL,version text,PRIMARY KEY(user_id,id));
 CREATE TABLE IF NOT EXISTS context_operations(user_id text NOT NULL REFERENCES context_users(id),id text NOT NULL,result jsonb NOT NULL,PRIMARY KEY(user_id,id));
 CREATE TABLE IF NOT EXISTS context_backups(id text PRIMARY KEY,user_id text NOT NULL REFERENCES context_users(id),at timestamptz NOT NULL DEFAULT now(),category text NOT NULL,data jsonb NOT NULL);
 CREATE TABLE IF NOT EXISTS context_rates(key text PRIMARY KEY,count integer NOT NULL,expires bigint NOT NULL);
 CREATE INDEX IF NOT EXISTS context_sessions_user ON context_sessions(user_id);
 CREATE INDEX IF NOT EXISTS context_backups_user ON context_backups(user_id,at);`);
  });
}
// Older deployments passed serialized JSON to a driver that serialized it again.
// Decode those rows on read; new writes bind JSON through text to avoid double encoding.
export function decodeJson(value: unknown): any {
  return typeof value === "string" ? JSON.parse(value) : value;
}
const entity = (r: any): Entity => ({
  id: r.id,
  kind: r.kind,
  rev: r.rev,
  deleted: r.deleted,
  data: decodeJson(r.data),
  updatedAt: r.updated_at,
  version: r.version ?? undefined,
});
export class CloudStore {
  constructor(
    public db: DB,
    public userId: string,
  ) {}
  async recoverCreationDates(entities: Entity[]) {
    const missing = entities.filter(e => e.kind === "note" && !noteCreatedAt(e));
    if (!missing.length) return entities;
    const wanted = new Set(missing.map(e => e.id));
    const dates = new Map<string, string>();
    const rows = await this.db.query(`WITH snapshots AS (
      SELECT CASE WHEN jsonb_typeof(data)='string' THEN (data #>> '{}')::jsonb ELSE data END AS payload
      FROM context_backups WHERE user_id=$1
    ) SELECT item->>'id' AS id,
      COALESCE(item->'data'->>'createdAt', CASE WHEN item->>'rev'='1' AND item->>'deleted'='false' THEN item->>'updatedAt' END) AS created_at
      FROM snapshots CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(payload)='array' THEN payload ELSE '[]'::jsonb END) AS item
      WHERE item->>'kind'='note' AND item->>'id' IN (SELECT jsonb_array_elements_text($2::text::jsonb))`, [this.userId, JSON.stringify([...wanted])]);
    for (const row of rows) {
      const date = row.created_at;
      if (typeof date === "string" && Number.isFinite(Date.parse(date)) && (!dates.has(row.id) || date < dates.get(row.id)!)) dates.set(row.id, date);
    }
    return entities.map(e => dates.has(e.id) ? {...e, data: {...e.data, createdAt: dates.get(e.id)}} : e);
  }
  async all() {
    const rows = await this.db.query("SELECT * FROM context_entities WHERE user_id=$1", [this.userId]);
    return this.recoverCreationDates(rows.map(entity));
  }
  async get(id: string) {
    const rows = await this.db.query("SELECT * FROM context_entities WHERE user_id=$1 AND id=$2", [this.userId, id]);
    return rows[0] ? (await this.recoverCreationDates([entity(rows[0])]))[0] : undefined;
  }
  async put(e: Entity) {
    await this.db.query(
      `INSERT INTO context_entities(user_id,id,kind,rev,deleted,data,updated_at,version) VALUES($1,$2,$3,$4,$5,$6::text::jsonb,$7,$8) ON CONFLICT(user_id,id) DO UPDATE SET kind=excluded.kind,rev=excluded.rev,deleted=excluded.deleted,data=excluded.data,updated_at=excluded.updated_at,version=excluded.version`,
      [
        this.userId,
        e.id,
        e.kind,
        e.rev,
        e.deleted,
        JSON.stringify(e.data),
        e.updatedAt,
        e.version ?? null,
      ],
    );
  }
  async push(input: Operation[]) {
    return this.db.transaction(async (tx) => {
      // Serialize a user's writes across all serverless instances, not just one process.
      await tx.query("SELECT id FROM context_users WHERE id=$1 FOR UPDATE", [
        this.userId,
      ]);
      const scoped = new CloudStore(tx, this.userId);
      const results = [];
      for (const raw of input) {
        const op = operationSchema.parse(raw);
        const prior = await tx.query(
          "SELECT result FROM context_operations WHERE user_id=$1 AND id=$2",
          [this.userId, op.id],
        );
        if (prior[0]) {
          results.push(decodeJson(prior[0].result));
          continue;
        }
        if (op.kind === "review" && (op.deleted || op.baseRev !== 0))
          throw new Error("Review events are immutable");
        let data = op.deleted ? op.data : validateData(op.kind, op.data);
        const current = await scoped.get(op.entityId);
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
            !(
              op.kind === "review" &&
              current &&
              isDeepStrictEqual(current.data, data)
            )
          ) {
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
            await scoped.put({
              id: conflictId,
              kind: "conflict",
              rev: 1,
              deleted: false,
              data: conflict,
              updatedAt: new Date().toISOString(),
            });
          }
        } else {
          await scoped.put(proposed);
          for (const id of op.resolve ?? []) {
            const c = await scoped.get(id);
            if (c?.kind === "conflict" && c.data.entityId === op.entityId)
              await scoped.put({ ...c, rev: c.rev + 1, deleted: true });
          }
        }
        const result = { id: op.id, conflictId };
        await tx.query(
          "INSERT INTO context_operations VALUES($1,$2,$3::text::jsonb)",
          [this.userId, op.id, JSON.stringify(result)],
        );
        results.push(result);
      }
      return results;
    });
  }
  async backup(category = "daily") {
    await this.db.query("SELECT id FROM context_users WHERE id=$1 FOR UPDATE", [
      this.userId,
    ]);
    const existing = await this.db.query(
      "SELECT id FROM context_backups WHERE user_id=$1 AND category=$2 AND at>now()-interval '24 hours'",
      [this.userId, category],
    );
    if (category === "daily" && existing.length) return;
    await this.db.query(
      "INSERT INTO context_backups(id,user_id,category,data) VALUES($1,$2,$3,$4::text::jsonb)",
      [randomUUID(), this.userId, category, JSON.stringify(await this.all())],
    );
    await this.db.query(
      "DELETE FROM context_backups WHERE id IN (SELECT id FROM context_backups WHERE user_id=$1 AND category=$2 ORDER BY at DESC OFFSET 14)",
      [this.userId, category],
    );
  }
  async snapshot() {
    return this.db.transaction(async (tx) => {
      const scoped = new CloudStore(tx, this.userId);
      await scoped.backup();
      const entities = await scoped.all();
      return {
        entities,
        schedules: exercises(entities).map((e) => ({ id: e.id, card: e.card })),
      };
    });
  }
}
