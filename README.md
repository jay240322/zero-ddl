<div align="center">

# zero-ddl

**Zero-dependency static analyzer, CLI, Agent Skill (`SKILL.md`), and `stdio` MCP server for catching dangerous PostgreSQL and MySQL migration locks before production.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/Dependencies-0-1f2937?style=flat-square)
![Protocol](https://img.shields.io/badge/MCP-stdio%20JSON--RPC%202.0-2563eb?style=flat-square)
![License](https://img.shields.io/badge/License-Apache--2.0-6b7280?style=flat-square)

[Quick Start](#how-to-use) • [Detection Rules](#detection-rules) • [Architecture](#system-architecture) • [Testing](#testing)

</div>

---

## Overview

A schema migration that executes in milliseconds on an empty local database can stall production traffic against live tables. An `ALTER TABLE` waiting behind a slow query creates a lock queue that blocks incoming `SELECT`, `INSERT`, and `UPDATE` requests until connection pools exhaust.

`zero-ddl` performs deterministic SQL DDL static analysis with **zero external runtime dependencies**, making it safe to run in local terminals, CI pipelines, **Cursor**, **Antigravity IDE**, **Claude Code**, **Claude Desktop**, and **Claude Cloud** sandboxes.

## System Architecture
<img width="2720" height="1366" alt="Gemini_Generated_Image_80abad9ff1aa546c" src="https://github.com/user-attachments/assets/8e47547e-7f97-4fdb-a4c3-ff49f5aa9eb5" />cat << 'EOF' > README.md

* **SQL Lexer (`src/parser/tokenizer.js`):** Strips `--` and `/* */` comments, preserves single/double-quoted literals and PostgreSQL `$$...$$` dollar-quoted blocks, and splits statements with exact line numbers.
* **DDL AST Parser (`src/parser/ddl-ast.js`):** Tracks transaction boundaries (`BEGIN` / `COMMIT` / `ROLLBACK`), `SET [LOCAL] lock_timeout` state, and classifies `CREATE`, `ALTER`, `DROP`, and `TRUNCATE` operations.
* **Lock Rules Engine (`src/rules/analyzer.js`):** Evaluates each AST node against PostgreSQL/MySQL lock severity rules and returns remediation steps.

## How to Use

### Prerequisites

* **Node.js 18+** (uses built-in `node:test`, `node:fs`, `node:path`, and `node:readline`).

### 1. Clone the Repository

```bash
git clone [https://github.com/jay240322/zero-ddl.git](https://github.com/jay240322/zero-ddl.git)
cd zero-ddl
```

### 2. Audit a SQL Migration

```bash
# Human-readable terminal report
node bin/zero-ddl.js audit path/to/migration.sql

# Machine-readable JSON output (ideal for CI & AI agents)
node bin/zero-ddl.js audit path/to/migration.sql --json
```

**Exit codes:** `0` (`SAFE`) • `1` (`UNSAFE`)

### 3. Install as an Agent Skill (`SKILL.md`)

Deploy `SKILL.md`, CLI scripts, and lock references into your project's IDE/agent skill directories:

```bash
# Install into .agents/, .cursor/, and .claude/ in the current repository
node bin/zero-ddl.js install

# Install for specific tools only
node bin/zero-ddl.js install --target cursor,antigravity,claude

# Global installation (home directory)
node bin/zero-ddl.js install --target antigravity --global
```

### 4. Run as an MCP Server (Claude Desktop / MCP Clients)

Add `zero-ddl` to your MCP client configuration (e.g., `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "zero-ddl": {
      "command": "node",
      "args": ["/absolute/path/to/zero-ddl/bin/zero-ddl.js", "mcp"]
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
| `DESTRUCTIVE_DROP_TABLE` / `TRUNCATE_TABLE` | `CRITICAL` | `ACCESS EXCLUSIVE` | Immediate data destruction or breaking table removal |
| `INDEX_WITHOUT_CONCURRENTLY` | `HIGH` | `SHARE` | Blocking `CREATE INDEX` builds |
| `MISSING_LOCK_TIMEOUT` | `HIGH` | `ACCESS EXCLUSIVE` | `ALTER TABLE` without `SET [LOCAL] lock_timeout` |
| `SET_NOT_NULL_BLOCKING_SCAN` | `HIGH` | `ACCESS EXCLUSIVE` | `SET NOT NULL` full table scan |
| `ADD_COLUMN_VOLATILE_DEFAULT` | `HIGH` | `ACCESS EXCLUSIVE` | Volatile defaults (`now()`, `gen_random_uuid()`) |
| `FOREIGN_KEY_WITHOUT_NOT_VALID` | `HIGH` | `SHARE ROW EXCLUSIVE` | Foreign key validation locking parent and child tables |
| `BREAKING_SCHEMA_CHANGE` | `HIGH` | `ACCESS EXCLUSIVE` | `DROP COLUMN`, `RENAME COLUMN`, or `RENAME TABLE` |
| `DROP_INDEX_WITHOUT_CONCURRENTLY` | `MEDIUM` | `ACCESS EXCLUSIVE` | Blocking `DROP INDEX` |

## Testing

```bash
npm run lint
npm test
```

Runs Node.js syntax checks (`node --check`) and the built-in `node:test` suite (`6/6` passing).

## Contributing

Bug reports and focused pull requests for new PostgreSQL/MySQL DDL rules are welcome. Open an issue first or fork the repo, run `npm test`, and submit a PR.

## License

Licensed under the **Apache-2.0 License**. Created by [Jay Patel](https://github.com/jay240322).
EOF
