/** Sends secrets directly from private stdin into Vercel's stdin. No secret output. */
import { createInterface } from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
const input = createInterface({ input: process.stdin, terminal: false });
console.log("Ready for private Vercel configuration");
const line = await new Promise<string>((resolve) =>
  input.once("line", resolve),
);
input.close();
const { databaseUrl, appOrigin } = JSON.parse(line);
for (const [name, value] of Object.entries({
  DATABASE_URL: databaseUrl,
  APP_ORIGIN: appOrigin,
  CRON_SECRET: randomBytes(32).toString("hex"),
})) {
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/vercel/dist/vc.js",
      "env",
      "add",
      name,
      "--environment",
      "production",
      "--yes",
      "--force",
      ...(name === "APP_ORIGIN" ? ["--no-sensitive"] : ["--sensitive"]),
      "--scope",
      "khaled-ca06",
      "--no-color",
    ],
    { input: String(value), encoding: "utf8" },
  );
  if (result.status !== 0) {
    console.error(
      JSON.stringify({ ok: false, variable: name, status: result.status }),
    );
    process.exit(1);
  }
  console.log(JSON.stringify({ configured: name }));
}
