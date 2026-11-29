import { it, expect } from "vitest";
import { testPostgres } from "./support/postgres";
import { CloudStore, migrate } from "../server/postgres";
import { blankNote, type Entity } from "../shared/model";
import { randomUUID } from "node:crypto";
it("preserves birth dates on stale-client edits and recovers exact legacy dates from user-scoped backups", async () => {
  const db = testPostgres();
  try {
    await migrate(db);
    for (const id of ["a", "b"]) await db.query("INSERT INTO context_users VALUES($1,$1,'salt','hash')", [id]);
    const store = new CloudStore(db, "a"), other = new CloudStore(db, "b");
    const data = {...blankNote(), sentence: "I like tea.", start: 7, end: 10, meaning: "чай"};
    const date = "2026-11-20T12:00:00.000Z", edited = "2026-11-29T12:00:00.000Z";
    const first: Entity = {id: "legacy", kind: "note", rev: 1, data, deleted: false, updatedAt: date};
    await store.put({...first, rev: 3, updatedAt: edited});
    await other.put({...first, rev: 3, updatedAt: edited});
    // Simulate the older, double-encoded backup format.
    await db.query("INSERT INTO context_backups(id,user_id,category,data) VALUES($1,$2,'daily',$3::text::jsonb)", [randomUUID(), "a", JSON.stringify(JSON.stringify([first]))]);
    expect((await store.get("legacy"))!.data.createdAt).toBe(date);
    expect((await other.get("legacy"))!.data.createdAt).toBeUndefined();
    await store.push([{id: randomUUID(), entityId: "legacy", kind: "note", baseRev: 3, data: {...data, meaning: "новый перевод"}, deleted: false, at: edited}]);
    expect((await store.get("legacy"))!.data.createdAt).toBe(date);
    await store.push([{id: randomUUID(), entityId: "new", kind: "note", baseRev: 0, data, deleted: false, at: edited}]);
    const created = (await store.get("new"))!;
    expect(created.data.createdAt).toBe(edited);
    await store.push([{id: randomUUID(), entityId: "new", kind: "note", baseRev: 1, baseVersion: created.version, data: {...data, createdAt: "2099-01-01T00:00:00Z"}, deleted: true, at: edited}]);
    expect((await store.get("new"))!.data.createdAt).toBe(edited);
  } finally {await db.close();}
});
