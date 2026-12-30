/**
 * Ambient types for `bun:sqlite`.
 *
 * Only resolved when the server is executed with Bun (`npm run start:bun`).
 * Node never imports this module — the runtime check in `db.ts` guards it.
 */
declare module "bun:sqlite" {
  export class Database {
    constructor(path: string, options?: { create?: boolean });
    exec(sql: string): void;
    close(): void;
    prepare(sql: string): unknown;
    run(sql: string, ...params: unknown[]): unknown;
    query(sql: string): unknown;
  }
}
