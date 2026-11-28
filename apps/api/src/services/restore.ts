import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import yauzl from 'yauzl';
import { BACKUP_FORMAT, type BackupManifest } from './backup';
import type { Storage } from './storage';

export class RestoreError extends Error {}

/** A zip opened for random access, with helpers to read an entry fully or line by line. */
export async function openBackup(file: string) {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, z) => (err ? reject(new RestoreError(`Cannot open the backup file: ${err.message}`)) : resolve(z))),
  );
  const entries = new Map<string, yauzl.Entry>();
  await new Promise<void>((resolve, reject) => {
    zip.on('entry', (e: yauzl.Entry) => {
      entries.set(e.fileName, e);
      zip.readEntry();
    });
    zip.on('end', resolve);
    zip.on('error', reject);
    zip.readEntry();
  });
  const stream = (name: string) =>
    new Promise<NodeJS.ReadableStream>((resolve, reject) => {
      const e = entries.get(name);
      if (!e) return reject(new RestoreError(`The backup has no "${name}"`));
      zip.openReadStream(e, (err, s) => (err || !s ? reject(err ?? new Error('no stream')) : resolve(s)));
    });
  const buffer = async (name: string) => {
    const chunks: Buffer[] = [];
    for await (const c of await stream(name)) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  };
  return { entries, stream, buffer, close: () => zip.close() };
}

/** Yield the JSON records of one table file in batches, checking nothing else. */
async function* batches(input: NodeJS.ReadableStream, size: number): AsyncGenerator<string[]> {
  let rest = '';
  let batch: string[] = [];
  for await (const chunk of input) {
    rest += (chunk as Buffer).toString('utf8');
    const lines = rest.split('\n');
    rest = lines.pop()!;
    for (const l of lines) {
      if (!l) continue;
      batch.push(l);
      if (batch.length >= size) {
        yield batch;
        batch = [];
      }
    }
  }
  if (rest) batch.push(rest);
  if (batch.length) yield batch;
}

export interface RestoreOptions {
  file: string;
  sql: postgres.Sql;
  storage: Storage;
  /** Wipe the current data first. Without it the database must be empty. */
  replace?: boolean;
  log?: (line: string) => void;
}

export interface RestoreResult {
  manifest: BackupManifest;
  rows: number;
  photos: number;
}

/**
 * Restore a backup zip into a database that already has the current schema (migrations applied).
 * The file is verified first (every table's checksum and row count), then everything is loaded in ONE transaction,
 * so a failure leaves the database untouched. Photos are written afterwards.
 */
export async function restoreBackup({ file, sql, storage, replace = false, log = () => {} }: RestoreOptions): Promise<RestoreResult> {
  const zip = await openBackup(file);
  try {
    // 1. Read and verify.
    const manifest = JSON.parse((await zip.buffer('manifest.json')).toString('utf8')) as BackupManifest;
    if (manifest.format !== BACKUP_FORMAT) throw new RestoreError(`This backup has format ${manifest.format}; this version of the app reads format ${BACKUP_FORMAT}`);
    log(`Backup from ${manifest.createdAt}: ${manifest.tables.length} tables, ${manifest.media.files} photos`);
    for (const t of manifest.tables) {
      const hash = createHash('sha256');
      let rows = 0;
      for await (const chunk of await zip.stream(`database/${t.name}.ndjson`)) {
        hash.update(chunk as Buffer);
        for (const byte of chunk as Buffer) if (byte === 10) rows++;
      }
      if (hash.digest('hex') !== t.sha256 || rows !== t.rows) throw new RestoreError(`Table "${t.name}" is damaged (checksum or row count does not match). Nothing was changed.`);
    }
    log('Backup file verified.');

    // 2. Make sure the target schema matches and, unless replacing, is empty.
    const existing = new Set((await sql`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`).map((r) => r.relname as string));
    for (const t of manifest.tables) if (!existing.has(t.name)) throw new RestoreError(`Table "${t.name}" does not exist here. Run the database migrations first (pnpm db:migrate), then restore.`);
    if (!replace) {
      for (const t of manifest.tables) {
        const [{ n }] = (await sql`select count(*)::int as n from ${sql(t.name)}`) as unknown as [{ n: number }];
        if (n > 0) throw new RestoreError(`The database already has data ("${t.name}" has ${n} rows). Restore into an empty database, or add --replace to erase it first.`);
      }
    }

    // 3. Load everything in one transaction.
    let total = 0;
    await sql.begin(async (tx) => {
      if (replace) {
        const all = [...existing].filter((n) => !n.startsWith('drizzle') && n !== '__drizzle_migrations');
        await tx.unsafe(`truncate table ${all.map((n) => `"${n}"`).join(', ')} restart identity cascade`);
      }
      for (const t of manifest.tables) {
        let n = 0;
        for await (const batch of batches(await zip.stream(`database/${t.name}.ndjson`), 500)) {
          const json = '[' + batch.join(',') + ']';
          await tx.unsafe(`insert into "${t.name}" select * from jsonb_populate_recordset(null::"${t.name}", $1::text::jsonb)`, [json]);
          n += batch.length;
        }
        total += n;
        log(`  ${t.name}: ${n}`);
      }
    });

    // 4. Photos (after the database, so a failure above never leaves stray files).
    let photos = 0;
    for (const name of zip.entries.keys()) {
      if (!name.startsWith('media/') || name.endsWith('/')) continue;
      const chunks: Buffer[] = [];
      for await (const c of await zip.stream(name)) chunks.push(c as Buffer);
      const key = name.slice('media/'.length);
      await storage.put(key, Buffer.concat(chunks), key.endsWith('.webp') ? 'image/webp' : key.endsWith('.png') ? 'image/png' : key.endsWith('.avif') ? 'image/avif' : 'image/jpeg');
      photos++;
    }
    log(`Restored ${total} records and ${photos} photos.`);
    return { manifest, rows: total, photos };
  } finally {
    zip.close();
  }
}
