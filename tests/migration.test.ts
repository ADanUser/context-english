import { it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createApp } from "../server/app";
import { createCloudApp } from "../server/cloud";
import { CloudStore } from "../server/postgres";
import { testPostgres } from "./support/postgres";
import { migrateLocal } from "../scripts/migrate-cloud";
import { blankNote } from "../shared/model";
it("moves local owner, password and delivered operations without overwriting a nonempty destination", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-migration-"));
  const local = await createApp({
    dataDir: dir,
    origin: "http://localhost",
    password: "migration-password",
  });
  const db = testPostgres();
  let cloud: Awaited<ReturnType<typeof createCloudApp>> | undefined;
  try {
    const op = {
      id: randomUUID(),
      entityId: "original",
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
    local.store.push([op]);
    expect(await migrateLocal(db, dir)).toBe(1);
    cloud = await createCloudApp(db, "http://localhost");
    const login = await cloud.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { origin: "http://localhost" },
      payload: { username: "owner", password: "migration-password" },
    });
    expect(login.statusCode).toBe(200);
    const store = new CloudStore(db, "owner");
    expect((await store.get("original"))?.version).toBe(op.id);
    await store.push([op]);
    expect((await store.all()).length).toBe(1);
    await expect(migrateLocal(db, dir)).rejects.toThrow(
      "Destination must be empty",
    );
    expect(await db.query("SELECT * FROM context_users")).toHaveLength(1);
  } finally {
    await cloud?.close();
    await local.app.close();
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
