---
name: zero-ddl
description: Audit SQL and ORM database migrations for PostgreSQL and MySQL lock hazards, full table rewrites, missing lock timeouts, and zero-downtime expand-contract violations. Use whenever creating, editing, or reviewing .sql migration files, Prisma/Alembic/Knex/Drizzle migrations, or ALTER/CREATE/DROP DDL statements.
license: Apache-2.0
compatibility: Requires Node.js 18+
metadata:
  author: jay240322
  version: "0.1.0"
---

# zero-ddl — Zero-Downtime Migration Auditor

Run deterministic static analysis on database DDL migrations before presenting them to the user or merging pull requests.

## Workflow

1. **Identify Target Files:** Locate new or modified `.sql` migration files (or generated ORM SML files) in the workspace or git diff.
2. **Run Deterministic Audit:** Execute the bundled CLI from this skill's directory:
   ```bash
   node bin/zero-ddl.js audit <path-to-migration.sql> --json
   ```
3. **Consult Lock Reference (If Needed):** For complex multi-table DDL or lock conflict edge cases, read `references/pg-lock-matrix.md`.
4. **Rewrite Unsafe DDL:** If `status` is `"UNSAFE"`, rewrite the migration using the `fix` guidance before returning code to the user:
   - Replace `CREATE INDEX` with `CREATE INDEX CONCURRENTLY` outside any `BEGIN ... COMMIT` transaction block.
   - Prepend `SET LOCAL lock_timeout = '2s';` (or `SET lock_timeout = '2s';` outside transactions) so blocked DDL fails fast instead of queueing live queries.
   - Replace `ALTER TABLE ... SET NOT NULL` with `CHECK (col IS NOT NULL) NOT VALID` followed by `VALIDATE CONSTRAINT`.
   - Replace destructive `DROP COLUMN`, `RENAME COLUMN`, or `ALTER COLUMN TYPE` with multi-phase **Expand-and-Contract** steps.

## Output Rules

- Always report the exact `risk` level (`SAFE`, `MEDIUM`, `HIGH`, `CRITICAL`) and list each flagged rule ID.
- Provide the complete, copy-pasteable safe SQL rewrite when any issue is detected.
