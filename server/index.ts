import { createApp } from "./app";
const port = Number(process.env.PORT ?? 3001);
const { app } = await createApp({
  dataDir: process.env.DATA_DIR ?? "data",
  origin: process.env.APP_ORIGIN ?? "http://localhost:5173",
  password: process.env.ADMIN_PASSWORD,
  serveStatic: true,
  logger: true,
});
await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, async () => {
    await app.close();
    process.exit(0);
  });
