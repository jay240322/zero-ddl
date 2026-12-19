<div align="center">

# zero-ddl

**Zero-dependency static analyzer, CLI, Agent Skill (`SKILL.md`), and `stdio` MCP server for catching dangerous PostgreSQL and MySQL migration locks before production.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/Dependencies-0-1f2937?style=flat-square)
![Protocol](https://img.shields.io/badge/MCP-stdio%20JSON--RPC%202.0-2563eb?style=flat-square)
![License](https://img.shields.io/badge/License-Apache--2.0-6b7280?style=flat-square)

[Quick Start](#quick-start-one-command) • [Detection Rules](#detection-rules) • [Architecture](#system-architecture) • [Testing](#testing)

</div>

---

## Overview

A schema migration that executes in milliseconds on an empty local database can stall production traffic against live tables. An `ALTER TABLE` waiting behind a slow query creates a lock queue that blocks incoming `SELECT`, `INSERT`, and `UPDATE` requests until connection pools exhaust.

`zero-ddl` performs deterministic SQL DDL static analysis with **zero external runtime dependencies**, making it safe to run in local terminals, CI pipelines, **Antigravity IDE**, **Cursor**, **Claude Code**, **Claude Desktop**, and **Claude Cloud** sandboxes.

## System Architecture

<img width="2720" height="1366" alt="zero-ddl System Architecture" src="https://github.com/user-attachments/assets/8e47547e-7f97-4fdb-a4c3-ff49f5aa9eb5" />

* **SQL Lexer (`src/parser/tokenizer.js`):** Strips `--` and `/* */` comments, preserves single/double-quoted literals, quoted schema-qualified identifiers, and PostgreSQL `$$...$$` dollar-quoted blocks, and splits statements with exact line numbers.
* **DDL AST Parser (`src/parser/ddl-ast.js`):** Tracks transaction boundaries (`BEGIN` / `COMMIT` / `ROLLBACK`), resets `lock_timeout` on transaction end, tracks newly created tables, and classifies `CREATE`, `ALTER`, `DROP`, and `TRUNCATE` operations.
* **Lock Rules Engine (`src/rules/analyzer.js`):** Evaluates each AST node against PostgreSQL/MySQL lock severity rules and returns remediation steps.

## Quick Start (One Command)

Run directly without installing (requires **Node.js 18+**):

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

# Machine-readable JSON output (ideal for CI & AI agents)
zero-ddl audit migrations/20260101_add_index.sql --json

# Audit from stdin
cat migration.sql | zero-ddl audit -

# Install Agent Skill to specific targets
zero-ddl install --target antigravity,cursor,claude --global

# Start stdio MCP server
zero-ddl mcp
```

### Run as an MCP Server (Claude Desktop / Cursor / MCP Clients)

Add `zero-ddl` to your MCP client configuration (e.g., `claude_desktop_config.json`):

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

Exposes the `audit_sql_migration` tool accepting either raw `sql` content or a `filePath`.

## Detection Rules

| Rule ID | Severity | Lock Mode | What It Catches |
| :--- | :--- | :--- | :--- |
| `CONCURRENT_INDEX_IN_TRANSACTION` | `CRITICAL` | `ERROR` | `CREATE INDEX CONCURRENTLY` inside `BEGIN ... COMMIT` |
| `ALTER_COLUMN_TYPE_REWRITE` | `CRITICAL` | `ACCESS EXCLUSIVE` | Column type changes triggering full table rewrites |
| `DESTRUCTIVE_DROP_TABLE` | `CRITICAL` | `ACCESS EXCLUSIVE` | `DROP TABLE` on an existing table |
| `DESTRUCTIVE_TRUNCATE_TABLE` | `CRITICAL` | `ACCESS EXCLUSIVE` | `TRUNCATE [TABLE]` on an existing table |
| `INDEX_WITHOUT_CONCURRENTLY` | `HIGH` | `SHARE` | Blocking `CREATE INDEX` builds |
| `MISSING_LOCK_TIMEOUT` | `HIGH` | `ACCESS EXCLUSIVE` | `ALTER TABLE` without `SET [LOCAL] lock_timeout` |
| `SET_NOT_NULL_BLOCKING_SCAN` | `HIGH` | `ACCESS EXCLUSIVE` | `SET NOT NULL` full table scan |
| `ADD_COLUMN_VOLATILE_DEFAULT` | `HIGH` | `ACCESS EXCLUSIVE` | Volatile defaults (`gen_random_uuid()`, `random()`, `clock_timestamp()`) |
| `FOREIGN_KEY_WITHOUT_NOT_VALID` | `HIGH` | `SHARE ROW EXCLUSIVE` | Foreign key validation locking parent and child tables |
| `ADD_UNIQUE_WITHOUT_USING_INDEX` | `HIGH` | `ACCESS EXCLUSIVE` | `ADD [CONSTRAINT] UNIQUE (...)` without `USING INDEX` |
| `ADD_PRIMARY_KEY_WITHOUT_USING_INDEX` | `HIGH` | `ACCESS EXCLUSIVE` | `ADD [CONSTRAINT] PRIMARY KEY (...)` without `USING INDEX` |
| `BREAKING_SCHEMA_CHANGE` | `HIGH` | `ACCESS EXCLUSIVE` | `DROP COLUMN`, `RENAME COLUMN`, or `RENAME TABLE` |
| `DROP_INDEX_WITHOUT_CONCURRENTLY` | `MEDIUM` | `ACCESS EXCLUSIVE` | Blocking `DROP INDEX` |

> **Smart defaults:** Warnings for `ALTER TABLE`, `CREATE INDEX`, `DROP TABLE`, and `TRUNCATE` are automatically skipped for tables created earlier in the same migration (except `CONCURRENT_INDEX_IN_TRANSACTION`, which is always invalid in PostgreSQL). `DEFAULT now()` is treated as non-volatile (PostgreSQL 11+ metadata-only default).

## Testing

```bash
npm run lint
npm test
```

Runs Node.js syntax checks (`node --check`) and the built-in `node:test` suite (`16/16` passing).

## Contributing

Bug reports and focused pull requests for new PostgreSQL/MySQL DDL rules are welcome. Open an issue first or fork the repo, run `npm test`, and submit a PR.

## License

Licensed under the **Apache-2.0 License**. See [LICENSE](LICENSE) for details.
