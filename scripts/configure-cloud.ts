/** Provisioning credentials arrive over hidden stdin, never shell arguments. */
import { createInterface } from "node:readline/promises";
import { connect } from "../server/postgres";
import { migrateLocal } from "./migrate-cloud";
import { resolve } from "node:path";
const rl = createInterface({ input: process.stdin, terminal: false });
console.log("Ready for private cloud configuration");
const line = await rl.question("");
rl.close();
const { databaseUrl } = JSON.parse(line);
const db = connect(databaseUrl);
try {
  const count = await migrateLocal(db, resolve("data"));
  console.log(JSON.stringify({ ok: true, migratedUsers: count }));
} catch (error) {
  console.error(
    JSON.stringify({
      ok: false,
      code: (error as any).code ?? "MIGRATION_FAILED",
    }),
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
