import "fake-indexeddb/auto";
import { afterEach, beforeAll, describe, it, expect, vi } from "vitest";
import { db, save, restoreBackup, exportBackup, csv } from "../src/db";
import { blankNote } from "../shared/model";
beforeAll(() => vi.stubGlobal("navigator", { onLine: false }));
afterEach(async () => {
  await db.entities.clear();
  await db.outbox.clear();
  await db.meta.clear();
});
const note = {
  ...blankNote(),
  sentence: "I had had lunch.",
  start: 6,
  end: 9,
  meaning: "пообедал",
};
describe("offline data", () => {
  it("atomically saves edits with version lineage", async () => {
    await save("note", note, "n");
    await save("note", { ...note, meaning: "съел" }, "n");
    const ops = (await db.outbox.toArray()).sort(
      (a, b) => a.baseRev - b.baseRev,
    );
    expect(ops).toHaveLength(2);
    expect(ops[1].baseVersion).toBe(ops[0].id);
    expect((await db.entities.get("n"))?.version).toBe(ops[1].id);
  });
  it("retains the creation date through edits, exports and restores", async () => {
    await save("note", note, "created");
    const first = (await db.entities.get("created"))!;
    expect(first.data.createdAt).toBe(first.updatedAt);
    await save("note", {...note, createdAt: "2099-01-01T00:00:00Z"}, "created");
    expect((await db.entities.get("created"))!.data.createdAt).toBe(first.data.createdAt);
    const backup = await exportBackup();
    await db.entities.clear(); await db.outbox.clear();
    await restoreBackup(backup);
    expect((await db.entities.get("created"))!.data.createdAt).toBe(first.data.createdAt);
  });
  it("keeps a local tombstone", async () => {
    await save("note", note, "n");
    await save("note", note, "n", true);
    expect((await db.entities.get("n"))?.deleted).toBe(true);
    expect(await db.outbox.count()).toBe(2);
  });
  it("rejects malformed imports without partial writes", async () => {
    await expect(
      restoreBackup({
        format: "context-english",
        version: 1,
        entities: [
          { id: "n", kind: "note", deleted: false, data: note },
          { id: "bad", kind: "note", deleted: false, data: {} },
        ],
      }),
    ).rejects.toThrow();
    expect(await db.entities.count()).toBe(0);
  });
  it("preserves history on roundtrip import without duplicating events", async () => {
    await save("note", note, "n");
    await save(
      "review",
      {
        noteId: "n",
        type: "word",
        mode: "cloze",
        rating: 3,
        at: new Date().toISOString(),
      },
      "r",
    );
    const backup = await exportBackup();
    await db.outbox.clear();
    await restoreBackup(backup);
    expect(await db.entities.where("kind").equals("review").count()).toBe(1);
    expect(await db.outbox.count()).toBe(1);
  });
  it("escapes CSV and prevents spreadsheet formula execution", () => {
    const output = csv([
      {
        id: "n",
        kind: "note",
        rev: 1,
        deleted: false,
        updatedAt: "",
        data: { ...note, meaning: "=CMD()" },
      },
    ]);
    expect(output).toContain('"\'=CMD()"');
  });
});
