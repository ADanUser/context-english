import type { IncomingMessage, ServerResponse } from "node:http";
import { createCloudApp } from "../server/cloud.js";
import { connect } from "../server/postgres.js";
let app: ReturnType<typeof createCloudApp> | undefined;
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  try {
    const url = process.env.DATABASE_URL;
    const preview = process.env.VERCEL_ENV === "preview";
    const origin =
      preview && process.env.VERCEL_URL
        ? "https://" + process.env.VERCEL_URL
        : process.env.APP_ORIGIN;
    const allowedOrigins =
      preview && process.env.VERCEL_BRANCH_URL
        ? ["https://" + process.env.VERCEL_BRANCH_URL]
        : [];
    if (!url || !origin) {
      res.statusCode = 503;
      res.end(JSON.stringify({ error: "Сервер ещё не настроен" }));
      return;
    }
    if (!app) {
      const db = connect(url);
      app = createCloudApp(db, origin, { allowedOrigins })
        .then(async (instance) => {
          await instance.ready();
          return instance;
        })
        .catch(async (e) => {
          app = undefined;
          await db.close();
          throw e;
        });
    }
    const instance = await app;
    instance.server.emit("request", req, res);
  } catch {
    res.statusCode = 503;
    res.end(JSON.stringify({ error: "База данных временно недоступна" }));
  }
}
