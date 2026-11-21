import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import staticFiles from "@fastify/static";
import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
  randomUUID,
} from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { z } from "zod";
import { Store } from "./store";
import { backupSchema, operationSchema, validateData } from "../shared/model";
export interface Config {
  dataDir: string;
  origin: string;
  password?: string;
  serveStatic?: boolean;
  logger?: boolean;
  authRateLimit?: number;
}
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export async function createApp(config: Config) {
  const app = Fastify({
    logger: config.logger ?? false,
    bodyLimit: 30 * 1024 * 1024,
  });
  const store = new Store(config.dataDir);
  const authPath = join(config.dataDir, "account.json");
  if (!existsSync(authPath)) {
    const password = config.password ?? randomBytes(18).toString("base64url");
    const salt = randomBytes(32).toString("hex");
    writeFileSync(
      authPath,
      JSON.stringify({
        salt,
        key: scryptSync(password, salt, 64).toString("hex"),
      }),
      { mode: 0o600 },
    );
    if (!config.password)
      writeFileSync(
        join(config.dataDir, "initial-password.txt"),
        password + "\n",
        { mode: 0o600 },
      );
  }
  const account = JSON.parse(readFileSync(authPath, "utf8"));
  // Preserve the original library and password as the owner account.
  store.sql.exec(
    `CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, key TEXT NOT NULL)`,
  );
  const columns = store.sql.prepare("PRAGMA table_info(sessions)").all() as {
    name: string;
  }[];
  if (!columns.some((c) => c.name === "user_id")) {
    await store.backup("before-multiuser");
    store.sql.exec(
      "ALTER TABLE sessions ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner'",
    );
  }
  store.sql
    .prepare("INSERT OR IGNORE INTO users VALUES(?,?,?,?)")
    .run("owner", "owner", account.salt, account.key);
  const stores = new Map<string, Store>([["owner", store]]);
  const userStores = new WeakMap<object, Store>();
  const identities = new WeakMap<object, { id: string; username: string }>();
  const library = (req: object) => userStores.get(req)!;
  const credentials = z.object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_-]{3,40}$/, "Логин: 3–40 латинских букв, цифр, _ или -")
      .default("owner"),
    password: z.string().min(1).max(500),
  });
  const secure = config.origin.startsWith("https:");
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    reply.header("Cache-Control", "no-store");
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers.origin !== config.origin
    )
      return reply.code(403).send({ error: "Недопустимый источник запроса" });
    if (
      ["/api/auth/login", "/api/auth/register"].includes(req.url.split("?")[0])
    )
      return;
    const token = req.cookies.session;
    const session = token
      ? (store.sql
          .prepare(
            "SELECT sessions.expires, users.id, users.username FROM sessions JOIN users ON users.id=sessions.user_id WHERE token=?",
          )
          .get(hash(token)) as
          | { expires: number; id: string; username: string }
          | undefined)
      : undefined;
    if (!session || session.expires < Date.now())
      return reply
        .code(401)
        .send({ error: "Войдите, чтобы синхронизировать данные" });
    if (
      req.headers["x-account-id"] &&
      req.headers["x-account-id"] !== session.id
    )
      return reply
        .code(401)
        .send({ error: "Аккаунт изменился. Войдите заново." });
    identities.set(req, { id: session.id, username: session.username });
    if (!stores.has(session.id))
      stores.set(
        session.id,
        new Store(join(config.dataDir, "users", session.id)),
      );
    userStores.set(req, stores.get(session.id)!);
  });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof z.ZodError)
      return reply.code(400).send({
        error:
          "Проверьте данные: " + err.issues.map((i) => i.message).join("; "),
      });
    const status = (err as any).statusCode ?? 500;
    req.log.error(err);
    reply.code(status).send({
      error:
        status === 429
          ? "Слишком много попыток. Подождите минуту."
          : status === 500
            ? "Не удалось обработать запрос"
            : (err as Error).message,
    });
  });
  app.get("/health", async () => ({ ok: true }));
  app.post(
    "/api/auth/login",
    {
      config: {
        rateLimit: { max: config.authRateLimit ?? 8, timeWindow: "1 minute" },
      },
    },
    async (req, reply) => {
      const { username, password } = credentials.parse(req.body);
      const user = store.sql
        .prepare("SELECT * FROM users WHERE username=?")
        .get(username) as
        | { id: string; username: string; salt: string; key: string }
        | undefined;
      const key = scryptSync(password, user?.salt ?? account.salt, 64);
      if (!user || !timingSafeEqual(key, Buffer.from(user.key, "hex")))
        return reply.code(401).send({ error: "Неверный логин или пароль" });
      const token = randomBytes(32).toString("hex");
      store.sql.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
      store.sql
        .prepare("INSERT INTO sessions(token,expires,user_id) VALUES(?,?,?)")
        .run(hash(token), Date.now() + 30 * 86400000, user.id);
      reply.setCookie("session", token, {
        httpOnly: true,
        secure,
        sameSite: "strict",
        path: "/",
        maxAge: 30 * 86400,
      });
      return { ok: true, user: { id: user.id, username: user.username } };
    },
  );
  app.post(
    "/api/auth/register",
    {
      config: {
        rateLimit: { max: config.authRateLimit ?? 5, timeWindow: "1 minute" },
      },
    },
    async (req, reply) => {
      const { username, password } = credentials.parse(req.body);
      if (password.length < 12)
        return reply
          .code(400)
          .send({ error: "Пароль должен содержать минимум 12 символов" });
      const salt = randomBytes(32).toString("hex");
      const id = randomUUID();
      const key = scryptSync(password, salt, 64).toString("hex");
      if (
        store.sql.prepare("SELECT id FROM users WHERE username=?").get(username)
      )
        return reply.code(409).send({ error: "Этот логин уже занят" });
      store.sql
        .prepare("INSERT INTO users VALUES(?,?,?,?)")
        .run(id, username, salt, key);
      return { ok: true };
    },
  );
  app.get("/api/auth/me", async (req) => ({
    ok: true,
    user: identities.get(req),
  }));
  app.post("/api/auth/logout", async (req, reply) => {
    if (req.cookies.session)
      store.sql
        .prepare("DELETE FROM sessions WHERE token=?")
        .run(hash(req.cookies.session));
    reply.clearCookie("session", { path: "/" });
    return { ok: true };
  });
  app.post("/api/auth/password", async (req) => {
    const { password, currentPassword } = z
      .object({
        password: z.string().min(12).max(500),
        currentPassword: z.string().max(500),
      })
      .parse(req.body);
    const user = store.sql
      .prepare("SELECT * FROM users WHERE id=?")
      .get(identities.get(req)!.id) as { salt: string; key: string };
    if (
      !timingSafeEqual(
        scryptSync(currentPassword, user.salt, 64),
        Buffer.from(user.key, "hex"),
      )
    )
      throw Object.assign(new Error("Неверный текущий пароль"), {
        statusCode: 400,
      });
    const salt = randomBytes(32).toString("hex");
    store.sql
      .prepare("UPDATE users SET salt=?,key=? WHERE id=?")
      .run(
        salt,
        scryptSync(password, salt, 64).toString("hex"),
        identities.get(req)!.id,
      );
    store.sql
      .prepare("DELETE FROM sessions WHERE user_id=?")
      .run(identities.get(req)!.id);
    return { ok: true };
  });
  app.get("/api/sync/pull", async (req) => ({
    entities: library(req).all(),
    serverTime: new Date().toISOString(),
  }));
  app.post("/api/sync/push", async (req) => {
    const { operations } = z
      .object({ operations: z.array(operationSchema).max(500) })
      .parse(req.body);
    return { results: library(req).push(operations) };
  });
  app.get("/api/backup/export", async (req) => ({
    format: "context-english",
    version: 1,
    entities: library(req)
      .all()
      .filter((e) => e.kind !== "conflict"),
  }));
  app.post("/api/backup/restore", async (req) => {
    const backup = backupSchema.parse(req.body);
    for (const e of backup.entities)
      if (!e.deleted) validateData(e.kind, e.data);
    await library(req).backup("before-restore");
    const operations = backup.entities
      .filter((e) => e.kind !== "review" || !library(req).get(e.id))
      .map((e) => ({
        id: crypto.randomUUID(),
        entityId: e.id,
        kind: e.kind,
        baseRev: library(req).get(e.id)?.rev ?? 0,
        baseVersion: library(req).get(e.id)?.version,
        deleted: e.deleted,
        data: e.data,
        at: new Date().toISOString(),
      }));
    return { results: library(req).push(operations) };
  });
  if (config.serveStatic && existsSync(resolve("dist"))) {
    await app.register(staticFiles, { root: resolve("dist") });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith("/api/")
        ? reply.code(404).send({ error: "Не найдено" })
        : reply.sendFile("index.html"),
    );
  }
  const timer = setInterval(() => {
    for (const personal of stores.values())
      void personal.backup().catch((e) => app.log.error(e));
  }, 86400000);
  timer.unref();
  await store.backup();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    for (const personal of stores.values()) personal.close();
  });
  return { app, store };
}
