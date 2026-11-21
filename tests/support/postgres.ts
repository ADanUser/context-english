import { PGlite } from "@electric-sql/pglite";
import type { DB } from "../../server/postgres";
export function testPostgres() {
  const pg = new PGlite();
  const wrap = (client: any): DB => ({
    query: async (q, v = []) => {
      if (q.includes("pg_advisory_xact_lock")) return [];
      if (q.includes(";") && !v.length) {
        await client.exec(q);
        return [];
      }
      return (await client.query(q, v)).rows;
    },
    transaction: (fn) => client.transaction((tx: any) => fn(wrap(tx))),
    close: () => pg.close(),
  });
  return wrap(pg);
}
