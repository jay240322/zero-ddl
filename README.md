# zero-ddl

Zero-downtime database migration auditor and Agent Skill for **Antigravity**, **Cursor**, **Claude**, and **MCP** clients.

`zero-ddl` runs zero-dependency static analysis on SQL DDL migrations to catch PostgreSQL/MySQL table locks, full table rewrites, missing `lock_timeout`, and breaking expand-and-contract changes before they hit production.

## Quick Start (One Command)

Run directly without installing:

```bash
npx zero-ddl audit path/to/migration.sql
```

Install the Agent Skill into your IDE / AI coding agent directories:

```bash
# Install globally for Antigravity, Cursor, Claude, and .agents
npx zero-ddl install --target all --global

# Or install into the current project workspace
npx zero-ddl install --target all
```

Or install the CLI globally:

```bash
npm install -g zero-ddl
zero-ddl audit migrations/001_init.sql
```

## CLI Usage

```bash
# Audit a SQL file (exits 0 if SAFE, 1 if UNSAFE)
zero-ddl audit migrations/20260101_add_index.sql

# Machine-readable JSON output
zero-ddl audit migrations/20260101_add_index.sql --json

# Audit from stdin
cat migration.sql | zero-ddl audit -

# Install Agent Skill to specific targets
zero-ddl install --target antigravity,cursor,claude --global

# Start stdio MCP server
zero-ddl mcp
```

## Rules Checked

| Rule ID | Severity | Lock Mode | Description |
| :--- | :--- | :--- | :--- |
| `CONCURRENT_INDEX_IN_TRANSACTION` | CRITICAL | ERROR | `CREATE INDEX CONCURRENTLY` inside `BEGIN ... COMMIT` |
| `ALTER_COLUMN_TYPE_REWRITE` | CRITICAL | ACCESS EXCLUSIVE | `ALTER COLUMN ... TYPE` rewrites the table |
| `DESTRUCTIVE_DROP_TABLE` | CRITICAL | ACCESS EXCLUSIVE | `DROP TABLE` on an existing table |
| `DESTRUCTIVE_TRUNCATE_TABLE` | CRITICAL | ACCESS EXCLUSIVE | `TRUNCATE [TABLE]` on an existing table |
| `INDEX_WITHOUT_CONCURRENTLY` | HIGH | SHARE | `CREATE INDEX` without `CONCURRENTLY` |
| `MISSING_LOCK_TIMEOUT` | HIGH | ACCESS EXCLUSIVE | `ALTER TABLE` without `SET [LOCAL] lock_timeout` |
| `SET_NOT_NULL_BLOCKING_SCAN` | HIGH | ACCESS EXCLUSIVE | `SET NOT NULL` instead of `CHECK ... NOT VALID` + `VALIDATE` |
| `ADD_COLUMN_VOLATILE_DEFAULT` | HIGH | ACCESS EXCLUSIVE | `ADD COLUMN ... DEFAULT gen_random_uuid()/random()/clock_timestamp()` |
| `FOREIGN_KEY_WITHOUT_NOT_VALID` | HIGH | SHARE ROW EXCLUSIVE | `ADD CONSTRAINT ... FOREIGN KEY` without `NOT VALID` |
| `ADD_UNIQUE_WITHOUT_USING_INDEX` | HIGH | ACCESS EXCLUSIVE | `ADD [CONSTRAINT] UNIQUE (...)` without `USING INDEX` |
| `ADD_PRIMARY_KEY_WITHOUT_USING_INDEX` | HIGH | ACCESS EXCLUSIVE | `ADD [CONSTRAINT] PRIMARY KEY (...)` without `USING INDEX` |
| `BREAKING_SCHEMA_CHANGE` | HIGH | ACCESS EXCLUSIVE | `DROP COLUMN`, `RENAME COLUMN`, or `RENAME TO` |
| `DROP_INDEX_WITHOUT_CONCURRENTLY` | MEDIUM | ACCESS EXCLUSIVE | `DROP INDEX` without `CONCURRENTLY` |

> **Smart defaults:** Warnings for `ALTER TABLE`, `CREATE INDEX`, `DROP TABLE`, and `TRUNCATE` are automatically skipped for tables created earlier in the same migration (except `CONCURRENT_INDEX_IN_TRANSACTION`, which is always invalid in PostgreSQL). `DEFAULT now()` is treated as non-volatile (PostgreSQL 11+ metadata-only default).

## MCP Server

Add to your MCP client configuration (e.g. Claude Desktop or Cursor):

```json
{
  "mcpServers": {
    "zero-ddl": {
      "command": "npx",
      "args": ["-y", "zero-ddl", "mcp"]
    }
  }
}
```
