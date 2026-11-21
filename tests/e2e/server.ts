// Test-only origin switch. Never included in the runtime Docker image.
import { createServer } from "node:http";
import { createApp } from "../../server/app";
async function createTestApp() {
  if (!process.env.CLOUD_TEST)
    return (
      await createApp({
        dataDir: "/tmp/context-e2e",
        origin: "http://localhost:4173",
        password: "context-e2e-password",
        serveStatic: true,
        authRateLimit: 100,
      })
    ).app;
  const { testPostgres } = await import("../support/postgres");
  const { createCloudApp } = await import("../../server/cloud");
  const { scryptSync } = await import("node:crypto");
  const { resolve } = await import("node:path");
  const staticFiles = (await import("@fastify/static")).default;
  const db = testPostgres();
  const app = await createCloudApp(db, "http://localhost:4173", { test: true });
  const salt = "e2e-only";
  await db.query("INSERT INTO context_users VALUES($1,$2,$3,$4)", [
    "owner",
    "owner",
    salt,
    scryptSync("context-e2e-password", salt, 64).toString("hex"),
  ]);
  await app.register(staticFiles, { root: resolve("dist") });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith("/api/")
      ? reply.code(404).send({ error: "Not found" })
      : reply.sendFile("index.html"),
  );
  app.addHook("onClose", () => db.close());
  return app;
}
const app = await createTestApp();
await app.listen({ port: 4173, host: "127.0.0.1" });
const control = createServer(async (req, res) => {
  try {
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (req.url === "/stop") {
      if (app.server.listening) {
        const closed = new Promise<void>((resolve, reject) =>
          app.server.close((e) => (e ? reject(e) : resolve())),
        );
        app.server.closeAllConnections();
        await closed;
      }
    } else if (req.url === "/start") {
      if (!app.server.listening)
        await new Promise<void>((resolve, reject) => {
          app.server.once("error", reject);
          app.server.listen(4173, "127.0.0.1", () => {
            app.server.removeListener("error", reject);
            resolve();
          });
        });
    } else {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200);
    res.end("ok");
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
});
control.listen(4176, "127.0.0.1");
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, async () => {
    control.close();
    await app.close();
    process.exit(0);
  });
