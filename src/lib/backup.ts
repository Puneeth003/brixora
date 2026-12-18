import "server-only";
import mysql, { type RowDataPacket } from "mysql2";

// The whole database as one .sql file (Settings → Backup), like `mysqldump`: for every
// table DROP TABLE IF EXISTS + CREATE TABLE + INSERTs of its rows, then the views. It is
// read inside one consistent snapshot, so the file is a single moment in time even while
// people keep working. Restore with: mysql -u USER -p DATABASE < backup.sql
// (or phpMyAdmin → Import).
//
// Uses its own connection with raw values (no JSON parsing or date conversion), so what
// goes into the file is exactly what is stored.

/** Tables whose rows are short-lived security records: structure only, no rows. */
const STRUCTURE_ONLY = new Set(["sessions", "auth_attempts", "password_resets", "backup_requests"]);
const BATCH_ROWS = 200;
const BATCH_BYTES = 512 * 1024;

const q = (name: string) => `\`${name.replace(/`/g, "``")}\``;

function connect() {
  const core = mysql.createConnection({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASS ?? "",
    database: process.env.DB_NAME,
    charset: "utf8mb4_unicode_ci",
    timezone: "Z",
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    // JSON columns as their stored text (MariaDB's JSON would otherwise come back parsed).
    jsonStrings: true,
    connectTimeout: 10_000,
    ...(process.env.DB_SSL === "true" ? { ssl: { rejectUnauthorized: true } } : {}),
  });
  // Promise API for plain queries; the core connection streams big tables row by row.
  return Object.assign(core.promise(), { core });
}

/** One value as SQL. Only text, numbers, bytes and NULL are expected from the raw connection. */
function sqlValue(v: unknown) {
  if (v === null || v === undefined) return "NULL";
  if (Buffer.isBuffer(v)) return v.length ? `X'${v.toString("hex")}'` : "''";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "bigint") return v.toString();
  if (typeof v !== "string") throw new Error(`Backup: unexpected ${typeof v} value; refusing to write a wrong file`);
  return `'${v.replace(/[\0\n\r\x08\t\x1a'"\\]/g, (c) => ({ "\0": "\\0", "\n": "\\n", "\r": "\\r", "\x08": "\\b", "\t": "\\t", "\x1a": "\\Z", "'": "\\'", '"': '\\"', "\\": "\\\\" })[c]!)}'`;
}

export type BackupSummary = { tables: number; rows: number; bytes: number };

/** Table count, approximate rows and size, for the Backup page. */
export async function backupSummary(): Promise<BackupSummary> {
  const conn = connect();
  try {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS tables, COALESCE(SUM(table_rows), 0) AS \`rows\`, COALESCE(SUM(data_length + index_length), 0) AS bytes
         FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`,
    );
    const r = rows[0] ?? {};
    return { tables: Number(r.tables) || 0, rows: Number(r.rows) || 0, bytes: Number(r.bytes) || 0 };
  } finally {
    await conn.end().catch(() => {});
  }
}

/** The dump as a stream of text chunks. */
export async function* sqlDump(meta: { by: string }): AsyncGenerator<string> {
  const conn = connect();
  try {
    await conn.query("SET time_zone = '+00:00'");
    await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");

    const [[info]] = await conn.query<RowDataPacket[]>("SELECT DATABASE() AS db, VERSION() AS version, UTC_TIMESTAMP() AS at");
    const [list] = await conn.query<RowDataPacket[]>("SHOW FULL TABLES");
    const nameKey = Object.keys(list[0] ?? {}).find((k) => k.startsWith("Tables_in_")) ?? "";
    const tables = list.filter((r) => r.Table_type === "BASE TABLE").map((r) => String(r[nameKey]));
    const views = list.filter((r) => r.Table_type === "VIEW").map((r) => String(r[nameKey]));

    yield [
      `-- Brixora database backup`,
      `-- Database: ${info.db}   Server: ${info.version}`,
      `-- Made: ${info.at} UTC by ${meta.by.replace(/[\r\n]/g, " ")}`,
      `-- Tables: ${tables.length}   Views: ${views.length}`,
      `-- Rows of ${[...STRUCTURE_ONLY].join(", ")} are left out (sign-in sessions and codes).`,
      `-- Restore: mysql -u USER -p DATABASE < this-file.sql   (or phpMyAdmin → Import)`,
      ``,
      `SET NAMES utf8mb4;`,
      `SET time_zone = '+00:00';`,
      `SET @OLD_FOREIGN_KEY_CHECKS = @@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS = 0;`,
      `SET @OLD_UNIQUE_CHECKS = @@UNIQUE_CHECKS, UNIQUE_CHECKS = 0;`,
      `SET @OLD_SQL_MODE = @@SQL_MODE, SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';`,
      ``,
      ``,
    ].join("\n");

    for (const table of tables) {
      const [[create]] = await conn.query<RowDataPacket[]>(`SHOW CREATE TABLE ${q(table)}`);
      yield `--\n-- Table ${table}\n--\n\nDROP TABLE IF EXISTS ${q(table)};\n${create["Create Table"]};\n\n`;
      if (STRUCTURE_ONLY.has(table)) continue;

      const [cols] = await conn.query<RowDataPacket[]>(`SHOW COLUMNS FROM ${q(table)}`);
      // Generated columns are worked out by the server; inserting into them is an error.
      const columns = cols.filter((c) => !/VIRTUAL|STORED|PERSISTENT/i.test(String(c.Extra ?? ""))).map((c) => String(c.Field));
      if (!columns.length) continue;
      const head = `INSERT INTO ${q(table)} (${columns.map(q).join(", ")}) VALUES\n`;

      const stream = conn.core.query({ sql: `SELECT ${columns.map(q).join(", ")} FROM ${q(table)}`, rowsAsArray: true }).stream({ highWaterMark: 500 });
      let batch: string[] = [];
      let size = 0;
      let count = 0;
      for await (const row of stream as AsyncIterable<unknown[]>) {
        const values = `(${row.map(sqlValue).join(",")})`;
        batch.push(values);
        size += values.length;
        count++;
        if (batch.length >= BATCH_ROWS || size >= BATCH_BYTES) {
          yield `${head}${batch.join(",\n")};\n`;
          batch = [];
          size = 0;
        }
      }
      if (batch.length) yield `${head}${batch.join(",\n")};\n`;
      yield `-- ${count} row${count === 1 ? "" : "s"}\n\n`;
    }

    for (const view of views) {
      const [[create]] = await conn.query<RowDataPacket[]>(`SHOW CREATE VIEW ${q(view)}`);
      // Without the DEFINER the view belongs to whoever restores it (another host's user).
      const sql = String(create["Create View"]).replace(/\sDEFINER=`[^`]*`@`[^`]*`/i, "");
      yield `--\n-- View ${view}\n--\n\nDROP VIEW IF EXISTS ${q(view)};\n${sql};\n\n`;
    }

    yield [
      `SET FOREIGN_KEY_CHECKS = @OLD_FOREIGN_KEY_CHECKS;`,
      `SET UNIQUE_CHECKS = @OLD_UNIQUE_CHECKS;`,
      `SET SQL_MODE = @OLD_SQL_MODE;`,
      ``,
      `-- Backup complete.`,
      ``,
    ].join("\n");
    await conn.query("COMMIT");
  } finally {
    await conn.end().catch(() => {});
  }
}

/** The dump as a web stream, gzipped when asked. */
export function sqlDumpStream(meta: { by: string }, gzip: boolean): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const gen = sqlDump(meta);
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await gen.next();
        if (done) controller.close();
        else controller.enqueue(enc.encode(value));
      } catch (e) {
        console.error("[backup] dump failed", e);
        // Mark the file as broken rather than ending it silently.
        controller.enqueue(enc.encode("\n-- BACKUP FAILED PART-WAY: this file is incomplete. Download it again.\n"));
        controller.error(e);
      }
    },
    async cancel() {
      await gen.return(undefined);
    },
  });
  return gzip ? body.pipeThrough(new CompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>) : body;
}
