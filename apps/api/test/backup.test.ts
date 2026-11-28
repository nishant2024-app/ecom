import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schema as s } from '@dairy/db';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { openBackup, restoreBackup, RestoreError } from '../src/services/restore';
import { createStorage } from '../src/services/storage';
import { createTestApp, staffHeaders, signInAndroid, type TestApp } from './helpers';

let t: TestApp;
let dir: string;
const migratorUrl = process.env.TEST_DATABASE_MIGRATOR_URL ?? 'postgres://migrator:migrator@localhost:5432/dairy_test';
const target = new URL(migratorUrl);
target.pathname = '/dairy_restore_test';
const adminUrl = new URL(migratorUrl);
adminUrl.pathname = '/postgres';

beforeAll(async () => {
  t = await createTestApp();
  dir = await mkdtemp(path.join(os.tmpdir(), 'backup-test-'));
});
afterAll(async () => {
  await t.close();
  await rm(dir, { recursive: true, force: true });
});

async function freshTargetDb() {
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  await admin.unsafe('drop database if exists dairy_restore_test with (force)');
  await admin.unsafe('create database dairy_restore_test');
  await admin.end();
  const db = postgres(target.toString(), { max: 1, onnotice: () => {} });
  await db.unsafe('create extension if not exists pg_trgm');
  await db.end();
  const cwd = fileURLToPath(new URL('../../../packages/db', import.meta.url));
  execFileSync('npx', ['tsx', 'scripts/migrate.ts'], {
    cwd,
    env: { ...process.env, APP_ENV: 'test', DATABASE_MIGRATOR_URL: target.toString(), DATABASE_URL: target.toString().replace('migrator:migrator', 'app:app') },
    stdio: 'pipe',
  });
}

describe('site backup', () => {
  it('is owner only, is audited and cannot be triggered from another site', async () => {
    const admin = await staffHeaders(t, 'admin');
    expect((await t.app.inject({ method: 'GET', url: '/v1/admin/backup/download', headers: admin })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/v1/admin/backup', headers: admin })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/v1/admin/backup/download' })).statusCode).toBe(401);
    const customer = await signInAndroid(t.app);
    expect((await t.app.inject({ method: 'GET', url: '/v1/admin/backup/download', headers: customer.headers })).statusCode).toBe(403);
    const owner = await staffHeaders(t, 'owner');
    const cross = await t.app.inject({ method: 'GET', url: '/v1/admin/backup/download', headers: { ...owner, 'sec-fetch-site': 'cross-site' } });
    expect(cross.statusCode).toBe(403);
  });

  it('downloads a complete zip, restores it into an empty database, and refuses to overwrite by accident', async () => {
    const owner = await staffHeaders(t, 'owner');
    const storage = t.app.deps.storage!;

    // A customer, an address and a photo, so there is personal data and a file to carry.
    const buyer = await signInAndroid(t.app);
    await t.app.inject({
      method: 'POST',
      url: '/v1/store/me/addresses',
      headers: buyer.headers,
      payload: { name: 'Asha Test', phone: '98765 43210', line1: 'B-704, Sai Residency', city: 'Pune', pincode: '411045' },
    });
    const photoBytes = Buffer.from('RIFF-fake-webp-bytes-for-test');
    await storage.put('backup-test/photo-480.webp', photoBytes, 'image/webp');
    await t.db
      .insert(s.siteMedia)
      .values({ id: 'smd_backuptest', key: 'backup-test/photo-480.webp', width: 480, height: 480, variants: [{ width: 480, height: 480, key: 'backup-test/photo-480.webp' }], alt: 'test' });

    const overview = await t.app.inject({ method: 'GET', url: '/v1/admin/backup', headers: owner });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().photos).toBeGreaterThanOrEqual(1);
    expect(overview.json().tables.map((x: { name: string }) => x.name)).not.toContain('sessions');

    const res = await t.app.inject({ method: 'GET', url: '/v1/admin/backup/download', headers: { ...owner, 'sec-fetch-site': 'same-origin' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="site-backup-\d{8}-\d{4}\.zip"$/);
    expect(res.headers['cache-control']).toBe('no-store');
    const file = path.join(dir, 'backup.zip');
    await writeFile(file, res.rawPayload);

    const audits = await t.db.select().from(s.auditLog).where(eq(s.auditLog.action, 'backup.download'));
    expect(audits.length).toBeGreaterThanOrEqual(1);

    const zip = await openBackup(file);
    const manifest = JSON.parse((await zip.buffer('manifest.json')).toString());
    expect(manifest.tables.map((x: { name: string }) => x.name)).toEqual(expect.arrayContaining(['customers', 'orders', 'products', 'addresses', 'site_media']));
    for (const gone of ['sessions', 'idempotency_keys', 'webhook_events']) {
      expect(zip.entries.has(`database/${gone}.ndjson`)).toBe(false);
    }
    expect(zip.entries.has('media/backup-test/photo-480.webp')).toBe(true);
    expect(zip.entries.has('README.txt')).toBe(true);
    expect((await zip.buffer('database/addresses.ndjson')).toString()).toContain('Sai Residency');
    zip.close();

    // Restore into a brand new database with the same schema.
    await freshTargetDb();
    const dest = postgres(target.toString(), { max: 2, onnotice: () => {} });
    const mediaDir = path.join(dir, 'media');
    const destStorage = createStorage(loadConfig({ ...process.env, MEDIA_DIR: mediaDir }));
    const result = await restoreBackup({ file, sql: dest, storage: destStorage });
    expect(result.photos).toBeGreaterThanOrEqual(1);

    const source = postgres(migratorUrl, { max: 1, onnotice: () => {} });
    for (const tbl of manifest.tables as { name: string; rows: number }[]) {
      const [{ n }] = (await dest.unsafe(`select count(*)::int as n from "${tbl.name}"`)) as unknown as [{ n: number }];
      expect(n, tbl.name).toBe(tbl.rows);
    }
    // Values survive exactly, including money, dates, jsonb and the array column.
    const q = "select md5(string_agg(to_jsonb(x)::text, '|' order by x.id)) h from ";
    for (const tbl of ['products', 'product_variants', 'customers', 'addresses', 'site_media', 'orders']) {
      expect((await dest.unsafe(`${q}"${tbl}" x`))[0]!.h, tbl).toBe((await source.unsafe(`${q}"${tbl}" x`))[0]!.h);
    }
    const zones = "select md5(string_agg(to_jsonb(x)::text, '|' order by x.code)) h from shipping_zones x";
    expect((await dest.unsafe(zones))[0]!.h).toBe((await source.unsafe(zones))[0]!.h);
    await source.end();
    expect((await destStorage.read('backup-test/photo-480.webp'))!.equals(photoBytes)).toBe(true);

    // Safety: a second restore into a database that has data is refused, and --replace works.
    await expect(restoreBackup({ file, sql: dest, storage: destStorage })).rejects.toThrow(/already has data/);
    const again = await restoreBackup({ file, sql: dest, storage: destStorage, replace: true });
    expect(again.rows).toBe(result.rows);
    await dest.end();

    // A damaged file is rejected before anything is written.
    const broken = path.join(dir, 'broken.zip');
    await writeFile(broken, res.rawPayload.subarray(0, 200));
    await expect(restoreBackup({ file: broken, sql: postgres(target.toString(), { max: 1 }), storage: destStorage })).rejects.toBeInstanceOf(RestoreError);

    await t.db.delete(s.siteMedia).where(eq(s.siteMedia.id, 'smd_backuptest'));
    await storage.delete('backup-test/photo-480.webp');
  }, 60_000);
});
