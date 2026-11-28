import { createHash } from 'node:crypto';
import { PassThrough, type Readable } from 'node:stream';
import type postgres from 'postgres';
import { ZipFile } from 'yazl';
import type { Storage } from './storage';

/** Tables that are not worth keeping: sign-in sessions (people just sign in again), request dedupe and webhook dedupe. */
export const EXCLUDED_TABLES = ['sessions', 'idempotency_keys', 'webhook_events'] as const;

export const BACKUP_FORMAT = 1;

export interface BackupManifest {
  format: number;
  app: string;
  createdAt: string;
  /** Tables in the order they must be restored (parents before children). */
  tables: { name: string; rows: number; sha256: string }[];
  media: { files: number; missing: string[] };
  excluded: string[];
}

/** Table names in dependency order (a table comes after every table it references), excluding ephemeral tables. */
export async function tableOrder(sql: postgres.Sql | postgres.TransactionSql): Promise<string[]> {
  const tables = (await sql`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`).map(
    (r) => r.name as string,
  );
  const edges = await sql`select conrelid::regclass::text as child, confrelid::regclass::text as parent from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`;
  const wanted = new Set(tables.filter((t) => !(EXCLUDED_TABLES as readonly string[]).includes(t)));
  const deps = new Map<string, Set<string>>([...wanted].map((t) => [t, new Set()]));
  for (const e of edges) {
    const child = String(e.child)
      .replace(/^public\./, '')
      .replace(/"/g, '');
    const parent = String(e.parent)
      .replace(/^public\./, '')
      .replace(/"/g, '');
    if (child !== parent && wanted.has(child) && wanted.has(parent)) deps.get(child)!.add(parent);
  }
  const out: string[] = [];
  const done = new Set<string>();
  while (out.length < wanted.size) {
    const ready = [...wanted].filter((t) => !done.has(t) && [...deps.get(t)!].every((d) => done.has(d))).sort();
    if (!ready.length) throw new Error('Foreign keys form a cycle; the backup order cannot be worked out');
    for (const t of ready) {
      done.add(t);
      out.push(t);
    }
  }
  return out;
}

const README = (createdAt: string) => `MULSHI DAIRY SITE BACKUP
Created: ${createdAt}

This file is a complete copy of your shop's data:
  database/<table>.ndjson   one JSON record per line, for every table
  media/...                 your product and site photos
  manifest.json             the table list with row counts and checksums

KEEP IT PRIVATE. It contains customer names, phone numbers, emails and delivery
addresses, and your store settings. Store it somewhere only you can open.

It does not contain sign-in sessions (everyone signs in again after a restore) or
your secret keys (those live in the server's .env file; keep a separate copy).

To restore on a server: DEPLOYMENT.md, "Restore a site backup" (docs/21-backup-and-restore.md).
`;

/** Collect every photo key referenced by the database. */
export async function mediaKeys(sql: postgres.Sql | postgres.TransactionSql): Promise<string[]> {
  const rows = await sql`
    select k from (
      select r2_key as k from product_media
      union select v->>'key' from product_media, jsonb_array_elements(variants) v
      union select key from site_media
      union select v->>'key' from site_media, jsonb_array_elements(variants) v
    ) x where k is not null order by 1`;
  return rows.map((r) => r.k as string);
}

/**
 * Stream a complete backup as a zip. All tables are read inside one repeatable-read transaction, so the copy is a consistent
 * snapshot even while the shop is taking orders. Nothing is held in memory beyond one batch of rows or one photo.
 */
export function createBackupStream(sql: postgres.Sql, storage: Storage, app = 'mulshi-dairy-api', now = new Date()): Readable {
  const zip = new ZipFile();
  const out = zip.outputStream as unknown as Readable;
  const createdAt = now.toISOString();

  void (async () => {
    try {
      await sql.begin('isolation level repeatable read read only', async (tx) => {
        const names = await tableOrder(tx);
        zip.addBuffer(Buffer.from(README(createdAt)), 'README.txt');
        const tables: BackupManifest['tables'] = [];
        for (const name of names) {
          const pass = new PassThrough();
          zip.addReadStream(pass, `database/${name}.ndjson`);
          const hash = createHash('sha256');
          let rows = 0;
          const write = async (line: string) => {
            const buf = Buffer.from(line);
            hash.update(buf);
            if (!pass.write(buf)) await new Promise<void>((r) => pass.once('drain', () => r()));
          };
          // Table names come from pg_class, never from a request, and are still quoted as identifiers.
          for await (const batch of tx`select to_jsonb(t) as j from ${tx(name)} t`.cursor(500)) {
            let chunk = '';
            for (const r of batch) {
              chunk += JSON.stringify(r.j) + '\n';
              rows++;
            }
            await write(chunk);
          }
          pass.end();
          tables.push({ name, rows, sha256: hash.digest('hex') });
        }
        const missing: string[] = [];
        let files = 0;
        for (const key of await mediaKeys(tx)) {
          const body = await storage.read(key);
          if (!body) {
            missing.push(key);
            continue;
          }
          zip.addBuffer(body, `media/${key}`, { compress: false });
          files++;
        }
        const manifest: BackupManifest = { format: BACKUP_FORMAT, app, createdAt, tables, media: { files, missing }, excluded: [...EXCLUDED_TABLES] };
        zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'manifest.json');
      });
      zip.end();
    } catch (e) {
      out.destroy(e as Error);
    }
  })();
  return out;
}
