import Fastify from "fastify";
import cookie from "@fastify/cookie";
import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { CloudStore, decodeJson, migrate, type DB } from "./postgres.js";
import {
  backupSchema,
  operationSchema,
  validateData,
} from "../shared/model.js";
const scrypt = promisify(scryptCallback);
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export async function createCloudApp(
  db: DB,
  origin: string,
  {
    test = false,
    allowedOrigins = [],
  }: { test?: boolean; allowedOrigins?: string[] } = {},
) {
  const trustedOrigins = new Set([origin, ...allowedOrigins]);
  await migrate(db);
  const app = Fastify({ bodyLimit: 4 * 1024 * 1024, trustProxy: true });
  await app.register(cookie);
  const identity = new WeakMap<object, { id: string; username: string }>();
  const library = (req: object) => new CloudStore(db, identity.get(req)!.id);
  const credentials = z.object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_-]{3,40}$/, "Логин: 3–40 латинских букв, цифр, _ или -"),
    password: z.string().min(1).max(500),
  });
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (req.url === "/health" || !req.url.startsWith("/api/")) return;
    if (req.url.split("?")[0] === "/api/cron/backups") {
      if (
        !process.env.CRON_SECRET ||
        req.headers.authorization !== "Bearer " + process.env.CRON_SECRET
      )
        return reply.code(401).send({ error: "Нет доступа" });
      return;
    }
    if (
      !["GET", "HEAD"].includes(req.method) &&
      !trustedOrigins.has(req.headers.origin ?? " ")
    )
      return reply.code(403).send({ error: "Недопустимый источник запроса" });
    if (
      ["/api/auth/login", "/api/auth/register"].includes(req.url.split("?")[0])
    ) {
      const limit = req.url.split("?")[0].endsWith("register") ? 5 : 8;
      const allowed = await db.transaction(async (tx) => {
        const key = hash(req.ip + ":" + req.url.split("?")[0]);
        const now = Date.now();
        const rows = await tx.query(
          `INSERT INTO context_rates(key,count,expires) VALUES($1,1,$2) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN context_rates.expires<$3 THEN 1 ELSE context_rates.count+1 END,expires=CASE WHEN context_rates.expires<$3 THEN $2 ELSE context_rates.expires END RETURNING count`,
          [key, now + 60000, now],
        );
        return rows[0].count <= (test ? 100 : limit);
      });
      if (!allowed)
        return reply
          .code(429)
          .send({ error: "Слишком много попыток. Подождите минуту." });
      return;
    }
    const token = req.cookies.session;
    if (!token)
      return reply
        .code(401)
        .send({ error: "Войдите, чтобы синхронизировать данные" });
    const users = await db.query(
      "SELECT u.id,u.username FROM context_sessions s JOIN context_users u ON u.id=s.user_id WHERE s.token=$1 AND s.expires>$2",
      [hash(token), Date.now()],
    );
    const user = users[0];
    if (
      !user ||
      (req.headers["x-account-id"] && req.headers["x-account-id"] !== user.id)
    )
      return reply
        .code(401)
        .send({ error: "Войдите заново для синхронизации" });
    identity.set(req, user);
  });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof z.ZodError)
      return reply.code(400).send({
        error:
          "Проверьте данные: " + err.issues.map((i) => i.message).join("; "),
      });
    app.log.error(err);
    reply
      .code((err as any).statusCode ?? 500)
      .send({ error: "Не удалось обработать запрос" });
  });
  app.get("/api/cron/backups", async () => {
    const users = await db.query("SELECT id FROM context_users");
    for (const user of users)
      await db.transaction((tx) => new CloudStore(tx, user.id).backup());
    await db.query("DELETE FROM context_sessions WHERE expires<$1", [
      Date.now(),
    ]);
    await db.query("DELETE FROM context_rates WHERE expires<$1", [Date.now()]);
    return { ok: true };
  });
  app.get("/health", async () => {
    await db.query("SELECT 1");
    return { ok: true };
  });
  app.post("/api/auth/register", async (req, reply) => {
    const { username, password } = credentials.parse(req.body);
    if (password.length < 12)
      return reply
        .code(400)
        .send({ error: "Пароль должен содержать минимум 12 символов" });
    const salt = randomBytes(32).toString("hex");
    const key = ((await scrypt(password, salt, 64)) as Buffer).toString("hex");
    const rows = await db.query(
      "INSERT INTO context_users(id,username,salt,key) VALUES($1,$2,$3,$4) ON CONFLICT(username) DO NOTHING RETURNING id",
      [randomUUID(), username, salt, key],
    );
    if (!rows.length)
      return reply.code(409).send({ error: "Этот логин уже занят" });
    return { ok: true };
  });
  app.post("/api/auth/login", async (req, reply) => {
    const { username, password } = credentials.parse(req.body);
    const rows = await db.query(
      "SELECT * FROM context_users WHERE username=$1",
      [username],
    );
    const user = rows[0];
    const key = (await scrypt(
      password,
      user?.salt ?? "invalid-user-timing-salt",
      64,
    )) as Buffer;
    if (!user || !timingSafeEqual(key, Buffer.from(user.key, "hex")))
      return reply.code(401).send({ error: "Неверный логин или пароль" });
    const token = randomBytes(32).toString("hex");
    await db.query("INSERT INTO context_sessions VALUES($1,$2,$3)", [
      hash(token),
      user.id,
      Date.now() + 30 * 86400000,
    ]);
    reply.setCookie("session", token, {
      path: "/",
      httpOnly: true,
      secure: origin.startsWith("https:"),
      sameSite: "strict",
      maxAge: 30 * 86400,
    });
    return { ok: true, user: { id: user.id, username: user.username } };
  });
  app.get("/api/auth/me", async (req) => ({
    ok: true,
    user: identity.get(req),
  }));
  app.post("/api/auth/logout", async (req, reply) => {
    await db.query("DELETE FROM context_sessions WHERE token=$1", [
      hash(req.cookies.session!),
    ]);
    reply.clearCookie("session", { path: "/" });
    return { ok: true };
  });
  app.post("/api/auth/password", async (req, reply) => {
    const { currentPassword, password } = z
      .object({
        currentPassword: z.string().max(500),
        password: z.string().min(12).max(500),
      })
      .parse(req.body);
    const user = (
      await db.query("SELECT * FROM context_users WHERE id=$1", [
        identity.get(req)!.id,
      ])
    )[0];
    if (
      !timingSafeEqual(
        (await scrypt(currentPassword, user.salt, 64)) as Buffer,
        Buffer.from(user.key, "hex"),
      )
    )
      return reply.code(400).send({ error: "Неверный текущий пароль" });
    const salt = randomBytes(32).toString("hex"),
      key = ((await scrypt(password, salt, 64)) as Buffer).toString("hex");
    await db.transaction(async (tx) => {
      await tx.query("UPDATE context_users SET salt=$1,key=$2 WHERE id=$3", [
        salt,
        key,
        user.id,
      ]);
      await tx.query("DELETE FROM context_sessions WHERE user_id=$1", [
        user.id,
      ]);
    });
    return { ok: true };
  });
  app.get("/api/sync/pull", async (req) => {
    const cursor =
      z.object({ cursor: z.string().max(100).optional() }).parse(req.query)
        .cursor ?? "";
    const store = library(req);
    await db.transaction((tx) => new CloudStore(tx, store.userId).backup());
    const rows = await db.query(
      "SELECT * FROM context_entities WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT 100",
      [store.userId, cursor],
    );
    const entities = [];
    let bytes = 0;
    for (const r of rows) {
      const e = {
        id: r.id,
        kind: r.kind,
        rev: r.rev,
        deleted: r.deleted,
        data: decodeJson(r.data),
        updatedAt: r.updated_at,
        version: r.version ?? undefined,
      };
      const size = Buffer.byteLength(JSON.stringify(e));
      if (bytes + size > 2000000 && entities.length) break;
      entities.push(e);
      bytes += size;
    }
    return {
      entities: await store.recoverCreationDates(entities),
      nextCursor:
        entities.length &&
        (rows.length === 100 || entities.length < rows.length)
          ? entities[entities.length - 1].id
          : null,
      serverTime: new Date().toISOString(),
    };
  });
  app.post("/api/sync/push", async (req) => {
    const { operations } = z
      .object({ operations: z.array(operationSchema).max(500) })
      .parse(req.body);
    return { results: await library(req).push(operations) };
  });
  app.get("/api/backup/export", async (req) => ({
    format: "context-english",
    version: 1,
    entities: (await library(req).all()).filter((e) => e.kind !== "conflict"),
  }));
  app.post("/api/backup/restore", async (req) => {
    const backup = backupSchema.parse(req.body);
    for (const e of backup.entities)
      if (!e.deleted) validateData(e.kind, e.data);
    const store = library(req);
    await db.transaction((tx) =>
      new CloudStore(tx, store.userId).backup("before-restore"),
    );
    const operations = [];
    for (const e of backup.entities) {
      const current = await store.get(e.id);
      if (e.kind === "review" && current) continue;
      operations.push({
        id: randomUUID(),
        entityId: e.id,
        kind: e.kind,
        baseRev: current?.rev ?? 0,
        baseVersion: current?.version,
        deleted: e.deleted,
        data: e.data,
        at: new Date().toISOString(),
      });
    }
    return { results: await store.push(operations) };
  });
  return app;
}
