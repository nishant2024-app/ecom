# Site backup and restore

The owner can download a **complete copy of the shop** from the admin panel, and restore it on any server. This is in addition to the nightly server backup ([DEPLOYMENT.md](../DEPLOYMENT.md) section 12). Use it before big changes, before moving servers, and as an off-site copy you hold yourself.

## Download (admin panel)

**Settings → Backup → Download full backup.** Only the **owner** sees this card. The browser saves `site-backup-YYYYMMDD-HHMM.zip`. Each download is recorded in the audit log (who, when), and the card shows when the last one was taken. It is limited to 3 downloads a minute.

### What is inside

| In the zip                  | What it is                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `database/<table>.ndjson`   | Every table, one JSON record per line: products, variants, stock batches and movements, orders, payments, refunds, customers, addresses, reviews, coupons, shipping zones, store settings, staff, audit log, notification outbox |
| `media/…`                   | Every product and storefront photo, all sizes (read from Cloudflare R2 or the server's disk)                                                |
| `manifest.json`             | Written last: the tables in restore order, row count and SHA-256 checksum of each, photo count, any photo files that were missing           |
| `README.txt`                | A short note for whoever opens the file                                                                                                     |

**Not included on purpose:** sign-in sessions (everyone just signs in again), request-dedupe and webhook-dedupe tables (temporary), and secret keys (`.env`: Google, Cashfree, R2, signing keys). Keep a separate private copy of `.env`.

### How it is made

The tables are read inside a single read-only, repeatable-read database transaction, so the copy is one consistent moment even while customers are ordering. The zip is streamed (rows in batches of 500, photos one at a time), so memory stays small. New tables you add later are included automatically; the order comes from the foreign keys.

### Keep it private

The file contains customer names, phone numbers, emails and delivery addresses. Treat it like the customer list itself: store it on an encrypted disk or a private drive, do not email it, and delete old copies. The download link works only for a signed-in owner and only from the admin site (cross-site requests are refused).

The file is read into the browser before saving, so a very large shop (several GB of photos) should use the server-side nightly backup instead.

## Restore (on the server)

Restoring needs the server (it uses the database owner login, which the admin panel never has).

1. The shop must already be deployed so the tables exist (DEPLOYMENT.md sections 2 to 8; the migration job creates them).
2. Copy the zip to the server, for example `scp site-backup-20261201-0900.zip deploy@server:/opt/dairy/backups/`.
3. Restore:

```bash
# Into an EMPTY database (a brand-new server):
/opt/dairy/app/scripts/restore-site-backup.sh /opt/dairy/backups/site-backup-20261201-0900.zip

# Over a shop that already has data: erases it first, asks you to type YES, stops the shop while it runs:
/opt/dairy/app/scripts/restore-site-backup.sh /opt/dairy/backups/site-backup-20261201-0900.zip --replace
```

What it does, in order:

1. **Verifies the file**: every table's checksum and row count must match the manifest. A damaged or incomplete file is refused and nothing is changed.
2. Refuses if the database already has rows, unless you pass `--replace`.
3. Loads every table in **one transaction** (all or nothing), parents before children.
4. Writes the photos to R2 or the server's disk.

Afterwards everyone must sign in again. On the development machine the same tool is `pnpm --filter @dairy/api restore-backup <file.zip> [--replace]` (set `DATABASE_MIGRATOR_URL`).

### Moving to a new server or a new photo storage

Deploy the new server, restore the zip, then update DNS. Photos go to whichever storage the **new** server's `.env` uses (R2 or disk), so this is also how to switch between them. The photo addresses in the database are keys, not full URLs, so nothing is rewritten.

### Version rule

The zip says which format it is. A server running a different table layout (for example older code) refuses with a clear message if a table is missing: deploy the same or a newer version, run the migrations, then restore.

## Tested

`apps/api/test/backup.test.ts` downloads a backup from a running API, restores it into a separate empty database, and compares row counts and content checksums of the main tables, the array column and a photo's bytes. It also checks that only the owner can download, that the download is audited, that cross-site requests are refused, that a second restore into a non-empty database is refused, and that `--replace` works.

Not tested against: a real Cloudflare R2 bucket, or backups larger than a few MB. Do a restore rehearsal on a spare server before you rely on it.
