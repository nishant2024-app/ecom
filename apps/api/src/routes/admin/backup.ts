import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { schema as s } from '@dairy/db';
import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { audit } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { createBackupStream, EXCLUDED_TABLES, mediaKeys, tableOrder } from '../../services/backup';

/** Full-site backup for the owner: every table and every photo in one zip. */
export default async function adminBackupRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const { db, sql } = app.deps.db;
  const storage = app.deps.storage!;

  app.get(
    '/backup',
    {
      config: { auth: 'staff', permission: 'staff.manage' },
      schema: {
        tags: ['Admin'],
        summary: 'Backup overview',
        description: 'What a backup contains, its approximate size and when the last one was downloaded. Owner only.',
      },
    },
    async () => {
      const tables = await tableOrder(sql);
      const counts: { name: string; rows: number }[] = [];
      for (const name of tables) counts.push({ name, rows: Number((await sql`select count(*)::int as n from ${sql(name)}`)[0]!.n) });
      const [last] = await db.select().from(s.auditLog).where(eq(s.auditLog.action, 'backup.download')).orderBy(desc(s.auditLog.at)).limit(1);
      return {
        tables: counts,
        records: counts.reduce((n, t) => n + t.rows, 0),
        photos: (await mediaKeys(sql)).length,
        excluded: [...EXCLUDED_TABLES],
        storage: storage.kind,
        lastDownload: last ? { at: last.at.toISOString(), by: last.actorId } : null,
      };
    },
  );

  app.get(
    '/backup/download',
    {
      config: { auth: 'staff', permission: 'staff.manage', rateLimit: { max: 3, timeWindow: '1 minute' } },
      schema: {
        tags: ['Admin'],
        summary: 'Download a full backup (zip)',
        description:
          'Streams a zip with every table (one JSON record per line), all product and site photos and a manifest with checksums. Contains customer personal data: owner only, recorded in the audit log. Restore with `pnpm --filter @dairy/api restore-backup`.',
        response: { 200: Type.Unknown({ description: 'application/zip' }) },
      },
    },
    async (req, reply) => {
      // A backup must be a deliberate action from the admin site (or a tool the owner runs), never a link on another website.
      const site = req.headers['sec-fetch-site'];
      if (site === 'cross-site') throw new AppError('forbidden', 403, 'Backups can only be downloaded from the admin panel');
      const now = app.deps.now?.() ?? new Date();
      await audit(db, req, 'backup.download', 'backup', 'site', null, { storage: storage.kind });
      const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="site-backup-${stamp}.zip"`)
        .header('cache-control', 'no-store')
        .send(createBackupStream(sql, storage, 'mulshi-dairy-api', now));
    },
  );
}
