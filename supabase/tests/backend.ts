// Database backend for the SQL tests.
//  - default: PGlite (fast, in process, one connection). Not real Postgres:
//    it runs PostgreSQL 19 and cannot do two concurrent transactions.
//  - SILAIBOOK_BACKEND=pg17: embedded-postgres 17 (real Postgres, same major
//    version family as Supabase). `npm run test:pg17` uses it.
// Both give the same tiny interface, so one test file runs on both.
import { createServer } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type EmbeddedPostgres from 'embedded-postgres';

export type Db = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<void>;
};
export type OpenDb = {
  db: Db;
  close(): Promise<void>;
  kind: 'pglite' | 'pg17';
  // Another connection to the same database (pg17 only; PGlite has one connection).
  connect?: () => Promise<{ db: Db; close(): Promise<void> }>;
};

export const BACKEND: 'pglite' | 'pg17' = process.env.SILAIBOOK_BACKEND === 'pg17' ? 'pg17' : 'pglite';
const here = __dirname;
export const migrationsDir = join(here, '..', 'migrations');
export const setupSql = () => readFileSync(join(here, 'setup.sql'), 'utf8');

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

// One embedded server per test file; every openDb() gets its own database.
let server: { pg: EmbeddedPostgres; dir: string; refs: number; next: number } | null = null;

export async function startServer() {
  if (server) return server;
  const { default: Embedded } = await import('embedded-postgres');
  const dir = mkdtempSync(join(tmpdir(), 'silaibook-pg17-'));
  const pg = new Embedded({ databaseDir: dir, user: 'postgres', password: 'pw', port: await freePort(), persistent: false, onLog: () => { }, onError: () => { } });
  await pg.initialise();
  await pg.start();
  server = { pg, dir, refs: 0, next: 1 };
  return server;
}

async function stopServer() {
  if (!server) return;
  const s = server;
  server = null;
  await s.pg.stop();
  rmSync(s.dir, { recursive: true, force: true });
}

export async function openDb(): Promise<OpenDb> {
  if (BACKEND === 'pglite') {
    const lite = new PGlite();
    return {
      kind: 'pglite',
      db: {
        query: async (sql, params) => ({ rows: (await lite.query(sql, params as unknown[] | undefined)).rows as never }),
        exec: async (sql) => {
          await lite.exec(sql);
        },
      },
      close: () => lite.close(),
    };
  }
  const s = await startServer();
  s.refs += 1;
  const name = `t${s.next++}`;
  await s.pg.createDatabase(name);
  const client = s.pg.getPgClient(name);
  await client.connect();
  return {
    kind: 'pg17',
    db: {
      query: async (sql, params) => ({ rows: (await client.query(sql, params as unknown[] | undefined)).rows as never }),
      exec: async (sql) => {
        await client.query(sql);
      },
    },
    connect: async () => {
      const extra = s.pg.getPgClient(name);
      await extra.connect();
      return {
        db: {
          query: async (sql, params) => ({ rows: (await extra.query(sql, params as unknown[] | undefined)).rows as never }),
          exec: async (sql) => {
            await extra.query(sql);
          },
        },
        close: () => extra.end(),
      };
    },
    close: async () => {
      await client.end();
      s.refs -= 1;
      if (s.refs === 0) await stopServer();
    },
  };
}

export function migrationFiles(filter: (name: string) => boolean = () => true): string[] {
  return readdirSync(migrationsDir).filter((f) => f.endsWith('.sql') && filter(f)).sort();
}

// Applies setup.sql (stub of Supabase roles, auth and storage) and the migrations.
export async function prepare(db: Db, filter: (name: string) => boolean = () => true) {
  await db.exec(setupSql());
  for (const f of migrationFiles(filter)) await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));
}
