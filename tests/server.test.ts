import { afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Store } from "../server/store";
import { createApp } from "../server/app";
import { blankNote, type Operation } from "../shared/model";
const dirs: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "context-test-"));
  dirs.push(d);
  return d;
};
afterEach(() =>
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })),
);
const op = (patch: Partial<Operation> = {}): Operation => ({
  id: randomUUID(),
  entityId: "n",
  kind: "note",
  baseRev: 0,
  deleted: false,
  data: {
    ...blankNote(),
    sentence: "I missed it.",
    start: 2,
    end: 8,
    meaning: "пропустил",
  },
  at: new Date().toISOString(),
  ...patch,
});
describe("sync durability", () => {
  it("deduplicates a retried request", () => {
    const s = new Store(dir());
    const a = op();
    s.push([a]);
    s.push([a]);
    expect(s.all()).toHaveLength(1);
    expect(s.get("n")?.rev).toBe(1);
    s.close();
  });
  it("preserves both conflicting edits and resolves explicitly", () => {
    const s = new Store(dir());
    s.push([op()]);
    s.push([
      op({
        baseRev: 1,
        baseVersion: s.get("n")?.version,
        data: { ...op().data, meaning: "A" },
      }),
    ]);
    const result = s.push([
      op({ baseRev: 1, data: { ...op().data, meaning: "B" } }),
    ]);
    const c = s.get(result[0].conflictId)!;
    expect(c.data.current.data.meaning).toBe("A");
    expect(c.data.proposed.data.meaning).toBe("B");
    s.push([
      op({
        baseRev: 2,
        baseVersion: s.get("n")?.version,
        data: c.data.proposed.data,
        resolve: [c.id],
      }),
    ]);
    expect(s.get("n")?.data.meaning).toBe("B");
    expect(s.get(c.id)?.deleted).toBe(true);
    s.close();
  });
  it("rejects a divergent version even when revision numbers match", () => {
    const s = new Store(dir());
    const initial = op();
    s.push([initial]);
    const a = op({
      baseRev: 1,
      baseVersion: initial.id,
      data: { ...initial.data, meaning: "device A" },
    });
    const b = op({
      baseRev: 1,
      baseVersion: initial.id,
      data: { ...initial.data, meaning: "device B" },
    });
    s.push([a]);
    s.push([b]);
    s.push([
      op({
        baseRev: 2,
        baseVersion: b.id,
        data: { ...initial.data, meaning: "device B again" },
      }),
    ]);
    expect(s.get("n")?.data.meaning).toBe("device A");
    expect(s.all().filter((e) => e.kind === "conflict")).toHaveLength(2);
    s.close();
  });
  it("does not resurrect a deleted card from a stale client", () => {
    const s = new Store(dir());
    s.push([op()]);
    s.push([
      op({ baseRev: 1, baseVersion: s.get("n")?.version, deleted: true }),
    ]);
    s.push([op({ baseRev: 1 })]);
    expect(s.get("n")?.deleted).toBe(true);
    expect(s.all().filter((e) => e.kind === "conflict")).toHaveLength(1);
    s.close();
  });
  it("rolls back invalid batches", () => {
    const s = new Store(dir());
    expect(() => s.push([op(), op({ entityId: "bad", data: {} })])).toThrow();
    expect(s.all()).toHaveLength(0);
    s.close();
  });
  it("backups contain a consistent live database", async () => {
    const folder = dir();
    const s = new Store(folder);
    s.push([op()]);
    const file = await s.backup();
    const Database = (await import("better-sqlite3")).default;
    const copy = new Database(join(folder, "backups", file));
    expect(
      (copy.prepare("SELECT COUNT(*) AS n FROM entities").get() as any).n,
    ).toBe(1);
    copy.close();
    s.close();
  });
});
describe("authentication and API", () => {
  it("requires authentication, checks origin, exports and restores", async () => {
    const { app } = await createApp({
      dataDir: dir(),
      origin: "http://localhost:5173",
      password: "test-password-123",
    });
    try {
      expect((await app.inject("/api/sync/pull")).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/auth/login",
            payload: { password: "test-password-123" },
          })
        ).statusCode,
      ).toBe(403);
      const login = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: { origin: "http://localhost:5173" },
        payload: { password: "test-password-123" },
      });
      expect(login.statusCode).toBe(200);
      const cookie = login.cookies[0].name + "=" + login.cookies[0].value;
      const headers = { origin: "http://localhost:5173", cookie };
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/sync/push",
            headers,
            payload: { operations: [op()] },
          })
        ).statusCode,
      ).toBe(200);
      const backup = (
        await app.inject({ url: "/api/backup/export", headers })
      ).json();
      expect(backup.entities).toHaveLength(1);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/backup/restore",
            headers,
            payload: backup,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (await app.inject({ url: "/api/sync/pull", headers })).json()
          .entities[0].rev,
      ).toBe(2);
    } finally {
      await app.close();
    }
  });
});
