import { PGlite } from "@electric-sql/pglite";
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createCloudApp } from "../server/cloud";
import { CloudStore, type DB } from "../server/postgres";
import { blankNote } from "../shared/model";
it("cloud API isolates accounts, persists sessions across instances, retries and resolves conflicts", async () => {
  const pg = new PGlite();
  // Advisory migration locks are provided by PostgreSQL; PGlite runs in one process.
  const wrap = (client: any): DB => ({
    query: async (q, v = []) => {
      if (q.includes("pg_advisory_xact_lock")) return [];
      if (q.includes(";") && !v.length) {
        await client.exec(q);
        return [];
      }
      return (await client.query(q, v)).rows;
    },
    transaction: (fn) => client.transaction((tx: any) => fn(wrap(tx))),
    close: () => pg.close(),
  });
  const db = wrap(pg);
  const app = await createCloudApp(db, "http://localhost", { test: true });
  let second: typeof app | undefined;
  const post = (url: string, data: any, cookie?: string, extra = {}) =>
    app.inject({
      method: "POST",
      url,
      payload: data,
      headers: {
        origin: "http://localhost",
        ...(cookie ? { cookie } : {}),
        ...extra,
      },
    });
  try {
    expect((await app.inject("/api/sync/pull")).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/auth/register",
          payload: { username: "alice", password: "password-123456" },
        })
      ).statusCode,
    ).toBe(403);
    for (const username of ["alice", "bob"])
      expect(
        (
          await post("/api/auth/register", {
            username,
            password: "password-123456",
          })
        ).statusCode,
      ).toBe(200);
    expect(
      (
        await post("/api/auth/register", {
          username: "alice",
          password: "password-123456",
        })
      ).statusCode,
    ).toBe(409);
    const login = async (username: string) => {
      const r = await post("/api/auth/login", {
        username,
        password: "password-123456",
      });
      expect(r.statusCode).toBe(200);
      return { cookie: "session=" + r.cookies[0].value, user: r.json().user };
    };
    const a = await login("alice"),
      b = await login("bob");
    const operation = {
      id: randomUUID(),
      entityId: "card",
      kind: "note" as const,
      baseRev: 0,
      deleted: false,
      data: {
        ...blankNote(),
        sentence: "I like tea.",
        start: 7,
        end: 10,
        meaning: "чай",
      },
      at: new Date().toISOString(),
    };
    expect(
      (await post("/api/sync/push", { operations: [operation] }, a.cookie))
        .statusCode,
    ).toBe(200);
    await post("/api/sync/push", { operations: [operation] }, a.cookie);
    const pull = async (cookie: string) =>
      (await app.inject({ url: "/api/sync/pull", headers: { cookie } })).json();
    expect((await pull(a.cookie)).entities).toHaveLength(1);
    expect((await pull(b.cookie)).entities).toHaveLength(0);
    expect(
      (
        await post("/api/sync/push", { operations: [] }, b.cookie, {
          "x-account-id": a.user.id,
        })
      ).statusCode,
    ).toBe(401);
    const store = new CloudStore(db, a.user.id);
    // Legacy Postgres.js deployments stored a JSON string inside JSONB.
    await db.query(
      "UPDATE context_entities SET data=$1::text::jsonb WHERE user_id=$2 AND id=$3",
      [JSON.stringify(JSON.stringify(operation.data)), a.user.id, "card"],
    );
    expect((await store.get("card"))?.data.meaning).toBe("чай");
    expect((await pull(a.cookie)).entities[0].data.meaning).toBe("чай");
    await db.query(
      "UPDATE context_operations SET result=$1::text::jsonb WHERE user_id=$2 AND id=$3",
      [
        JSON.stringify(JSON.stringify({ id: operation.id })),
        a.user.id,
        operation.id,
      ],
    );
    expect((await store.push([operation]))[0]).toEqual({ id: operation.id });

    await store.push([
      {
        ...operation,
        id: randomUUID(),
        baseRev: 1,
        baseVersion: operation.id,
        data: { ...operation.data, meaning: "tea" },
      },
    ]);
    const conflict = await store.push([
      {
        ...operation,
        id: randomUUID(),
        baseRev: 1,
        baseVersion: operation.id,
        data: { ...operation.data, meaning: "другая версия" },
      },
    ]);
    expect(conflict[0].conflictId).toBeTruthy();
    const current = (await store.get("card"))!;
    await store.push([
      {
        ...operation,
        id: randomUUID(),
        baseRev: current.rev,
        baseVersion: current.version,
        resolve: [conflict[0].conflictId!],
      },
    ]);
    expect((await store.get(conflict[0].conflictId!))?.deleted).toBe(true);
    await expect(
      store.push([
        {
          ...operation,
          id: randomUUID(),
          entityId: "invalid",
          data: {} as any,
        },
      ]),
    ).rejects.toThrow();
    expect(await store.get("invalid")).toBeUndefined();
    const backup = (
      await app.inject({
        url: "/api/backup/export",
        headers: { cookie: a.cookie },
      })
    ).json();
    expect(
      (await post("/api/backup/restore", backup, b.cookie)).statusCode,
    ).toBe(200);
    expect((await pull(b.cookie)).entities).toHaveLength(1);
    await db.query(
      `INSERT INTO context_entities(user_id,id,kind,rev,deleted,data,updated_at,version) SELECT $1,'page-'||i,'note',1,false,$2::jsonb,$3,NULL FROM generate_series(1,105) AS i`,
      [a.user.id, JSON.stringify(operation.data), operation.at],
    );
    const first = await pull(a.cookie);
    expect(first.entities).toHaveLength(100);
    expect(first.nextCursor).toBeTruthy();
    const next = (
      await app.inject({
        url: "/api/sync/pull?cursor=" + encodeURIComponent(first.nextCursor),
        headers: { cookie: a.cookie },
      })
    ).json();
    expect(next.entities.length).toBeGreaterThan(0);
    expect(next.nextCursor).toBeNull();
    expect(
      new Set([...first.entities, ...next.entities].map((e: any) => e.id)).size,
    ).toBe((await store.all()).length);
    expect((await app.inject("/api/cron/backups")).statusCode).toBe(401);
    const oldSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-cron-secret";
    try {
      expect(
        (
          await app.inject({
            url: "/api/cron/backups",
            headers: { authorization: "Bearer test-cron-secret" },
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      if (oldSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = oldSecret;
    }
    const preview = await createCloudApp(
      db,
      "https://preview-deployment.vercel.app",
      { test: true, allowedOrigins: ["https://preview-branch.vercel.app"] },
    );
    try {
      const request = {
        method: "POST" as const,
        url: "/api/auth/register",
        payload: { username: "x", password: "long-password-123" },
      };
      expect(
        (
          await preview.inject({
            ...request,
            headers: { origin: "https://preview-branch.vercel.app" },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await preview.inject({
            ...request,
            headers: { origin: "https://untrusted.example" },
          })
        ).statusCode,
      ).toBe(403);
    } finally {
      await preview.close();
    }
    second = await createCloudApp(db, "http://localhost", { test: true });
    expect(
      (
        await second.inject({
          url: "/api/auth/me",
          headers: { cookie: a.cookie },
        })
      ).json().user.id,
    ).toBe(a.user.id);
    expect(
      (
        await post(
          "/api/auth/password",
          {
            currentPassword: "password-123456",
            password: "new-password-123456",
          },
          a.cookie,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: "/api/auth/me", headers: { cookie: a.cookie } }))
        .statusCode,
    ).toBe(401);
    expect(
      (await app.inject({ url: "/api/auth/me", headers: { cookie: b.cookie } }))
        .statusCode,
    ).toBe(200);
    expect(
      (await db.query("SELECT * FROM context_backups")).length,
    ).toBeGreaterThan(0);
  } finally {
    await app.close();
    await second?.close();
    await db.close();
  }
}, 30000);
