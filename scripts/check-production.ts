/** Read-only production acceptance: secrets never leave memory or appear in output. */
import { readFileSync, existsSync } from "node:fs";
import { scryptSync, timingSafeEqual } from "node:crypto";
import Database from "better-sqlite3";
const origin = process.argv[2];
if (!origin?.startsWith("https://"))
  throw new Error("Pass the verified production HTTPS origin");
const statuses: Record<string, unknown> = {};
try {
  const health = await fetch(origin + "/health");
  statuses.health = health.status;
  statuses.database = health.ok && (await health.json()).ok;
  for (const path of ["/", "/sw.js", "/manifest.webmanifest"])
    statuses[path] = (await fetch(origin + path)).status;
  statuses.unauthenticated = (await fetch(origin + "/api/sync/pull")).status;
  statuses.csrf = (
    await fetch(origin + "/api/auth/login", {
      method: "POST",
      headers: {
        origin: "https://invalid.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ username: "owner", password: "invalid" }),
    })
  ).status;
  if (existsSync("data/initial-password.txt")) {
    const password = readFileSync("data/initial-password.txt", "utf8").trim();
    const local = new Database("data/context.sqlite", { readonly: true });
    const user = local
      .prepare("SELECT * FROM users WHERE id=?")
      .get("owner") as { salt: string; key: string };
    local.close();
    if (
      timingSafeEqual(
        scryptSync(password, user.salt, 64),
        Buffer.from(user.key, "hex"),
      )
    ) {
      const login = await fetch(origin + "/api/auth/login", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ username: "owner", password }),
      });
      statuses.login = login.status;
      const cookie = login.headers.get("set-cookie");
      statuses.secureCookie =
        !!cookie && /HttpOnly/i.test(cookie) && /Secure/i.test(cookie);
      if (login.ok && cookie) {
        const headers = { cookie: cookie.split(";")[0] };
        const identity = await fetch(origin + "/api/auth/me", { headers });
        statuses.identity = identity.status;
        const pull = await fetch(origin + "/api/sync/pull", { headers });
        statuses.sync = pull.status;
        if (pull.ok) statuses.records = (await pull.json()).entities.length;
        await fetch(origin + "/api/auth/logout", {
          method: "POST",
          headers: { ...headers, origin, "content-type": "application/json" },
          body: "{}",
        });
      }
    } else statuses.login = "Manual check needed: initial password changed";
  }
  console.log(JSON.stringify(statuses));
  if (
    statuses.health !== 200 ||
    statuses.unauthenticated !== 401 ||
    statuses.csrf !== 403 ||
    statuses.login === 401
  )
    process.exitCode = 1;
} catch {
  console.error(JSON.stringify({ error: "Production check failed", statuses }));
  process.exitCode = 1;
}
