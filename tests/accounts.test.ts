import { it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createApp } from "../server/app";
import { blankNote } from "../shared/model";
it("isolates accounts, operations, exports and password sessions; preserves owner", async () => {
  const dir = mkdtempSync(join(tmpdir(), "accounts-"));
  const { app } = await createApp({
    dataDir: dir,
    origin: "http://localhost",
    password: "owner-password-123",
  });
  const post = (url: string, data: any, cookie?: string, accountId?: string) =>
    app.inject({
      method: "POST",
      url,
      headers: {
        origin: "http://localhost",
        ...(cookie ? { cookie } : {}),
        ...(accountId ? { "x-account-id": accountId } : {}),
      },
      payload: data,
    });
  try {
    const login = async (username: string, password = "test-password-123") => {
      const r = await post("/api/auth/login", { username, password });
      expect(r.statusCode).toBe(200);
      return { cookie: "session=" + r.cookies[0].value, user: r.json().user };
    };
    expect(
      (
        await post("/api/auth/register", {
          username: "alice",
          password: "short",
        })
      ).statusCode,
    ).toBe(400);
    for (const username of ["alice", "bob"])
      expect(
        (
          await post("/api/auth/register", {
            username,
            password: "test-password-123",
          })
        ).statusCode,
      ).toBe(200);
    expect(
      (
        await post("/api/auth/register", {
          username: "alice",
          password: "test-password-123",
        })
      ).statusCode,
    ).toBe(409);
    const a = await login("alice"),
      b = await login("bob"),
      owner = await login("owner", "owner-password-123");
    const operation = {
      id: randomUUID(),
      entityId: "same-id",
      kind: "note",
      baseRev: 0,
      deleted: false,
      at: new Date().toISOString(),
      data: {
        ...blankNote(),
        sentence: "I like tea.",
        start: 7,
        end: 10,
        meaning: "чай",
      },
    };
    expect(
      (await post("/api/sync/push", { operations: [operation] }, a.cookie))
        .statusCode,
    ).toBe(200);
    const pull = async (cookie: string) =>
      (await app.inject({ url: "/api/sync/pull", headers: { cookie } })).json();
    expect((await pull(a.cookie)).entities).toHaveLength(1);
    expect((await pull(b.cookie)).entities).toHaveLength(0);
    expect((await pull(owner.cookie)).entities).toHaveLength(0);
    expect(
      (await post("/api/sync/push", { operations: [operation] }, b.cookie))
        .statusCode,
    ).toBe(200);
    expect((await pull(b.cookie)).entities).toHaveLength(1);
    expect(
      (await post("/api/sync/push", { operations: [] }, b.cookie, a.user.id))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          url: "/api/backup/export",
          headers: { cookie: a.cookie },
        })
      ).json().entities,
    ).toHaveLength(1);
    expect(
      (
        await post(
          "/api/auth/password",
          {
            currentPassword: "test-password-123",
            password: "alice-new-password",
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
    await login("alice", "alice-new-password");
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
