import { parseMigration } from '../parser/ddl-ast.js';

const SEVERITY_RANK = {
  SAFE: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4
};

export function auditSql(sql, filename = 'migration.sql') {
  const { statements, meta } = parseMigration(sql);
  const issues = [];

  for (const stmt of statements) {
    // Rule 1: CREATE INDEX without CONCURRENTLY (skip for newly created tables)
    if (stmt.type === 'CREATE_INDEX' && !stmt.concurrently && !stmt.isNewTable) {
      issues.push({
        rule: 'INDEX_WITHOUT_CONCURRENTLY',
        severity: 'HIGH',
        lockMode: 'SHARE',
        line: stmt.line,
        table: stmt.table,
        message: `CREATE INDEX on "${stmt.table}" acquires a SHARE lock and blocks all writes until finished.`,
        fix: 'Use CREATE INDEX CONCURRENTLY outside of any BEGIN/COMMIT transaction block.'
      });
    }

    // Rule 2: CREATE INDEX CONCURRENTLY inside a transaction block (always illegal in PostgreSQL)
    if (stmt.type === 'CREATE_INDEX' && stmt.concurrently && stmt.inTransaction) {
      issues.push({
        rule: 'CONCURRENT_INDEX_IN_TRANSACTION',
        severity: 'CRITICAL',
        lockMode: 'ERROR',
        line: stmt.line,
        table: stmt.table,
        message: 'CREATE INDEX CONCURRENTLY cannot run inside a transaction block (BEGIN...COMMIT) in PostgreSQL.',
        fix: 'Remove BEGIN/COMMIT around this statement or run it in a separate non-transactional migration file.'
      });
    }

    // Rule 3: DROP INDEX without CONCURRENTLY
    if (stmt.type === 'DROP_INDEX' && !stmt.concurrently) {
      issues.push({
        rule: 'DROP_INDEX_WITHOUT_CONCURRENTLY',
        severity: 'MEDIUM',
        lockMode: 'ACCESS EXCLUSIVE',
        line: stmt.line,
        table: stmt.target,
        message: `DROP INDEX "${stmt.target}" acquires an ACCESS EXCLUSIVE lock, blocking both reads and writes.`,
        fix: `Use DROP INDEX CONCURRENTLY IF EXISTS "${stmt.target}" outside a transaction block.`
      });
    }

    // Rule 4: ALTER TABLE hazards (skip for newly created tables)
    if (stmt.type === 'ALTER_TABLE' && !stmt.isNewTable) {
      // 4a. Missing lock_timeout before ALTER TABLE
      if (!stmt.hasLockTimeout) {
        issues.push({
          rule: 'MISSING_LOCK_TIMEOUT',
          severity: 'HIGH',
          lockMode: 'ACCESS EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `ALTER TABLE "${stmt.table}" runs without lock_timeout. If blocked by a slow query, it will queue and stall all incoming traffic.`,
          fix: `Prepend SET LOCAL lock_timeout = '2s'; (inside a transaction) or SET lock_timeout = '2s'; before altering "${stmt.table}".`
        });
      }

      // 4b. SET NOT NULL full table scan under ACCESS EXCLUSIVE
      if (stmt.action === 'SET_NOT_NULL') {
        issues.push({
          rule: 'SET_NOT_NULL_BLOCKING_SCAN',
          severity: 'HIGH',
          lockMode: 'ACCESS EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `SET NOT NULL on "${stmt.table}.${stmt.column}" locks the entire table while scanning all rows for NULLs.`,
          fix: `Add CHECK (${stmt.column} IS NOT NULL) NOT VALID first, then run VALIDATE CONSTRAINT in a separate step.`
        });
      }

      // 4c. ALTER COLUMN TYPE causes full table rewrite
      if (stmt.action === 'ALTER_COLUMN_TYPE') {
        issues.push({
          rule: 'ALTER_COLUMN_TYPE_REWRITE',
          severity: 'CRITICAL',
          lockMode: 'ACCESS EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `Changing column type on "${stmt.table}.${stmt.column}" rewrites the entire table while holding an ACCESS EXCLUSIVE lock.`,
          fix: 'Use Expand-and-Contract: add a new column, dual-write in application code, backfill in batches, switch reads, then drop the old column.'
        });
      }

      // 4d. ADD COLUMN with volatile DEFAULT
      if (stmt.action === 'ADD_COLUMN' && stmt.hasVolatileDefault) {
        issues.push({
          rule: 'ADD_COLUMN_VOLATILE_DEFAULT',
          severity: 'HIGH',
          lockMode: 'ACCESS EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `Adding "${stmt.table}.${stmt.column}" with a volatile DEFAULT (e.g., gen_random_uuid(), random(), clock_timestamp()) forces a full table rewrite.`,
          fix: 'Add the column as nullable without a default, set the default for new rows, backfill existing rows in batches, then add NOT NULL safely.'
        });
      }

      // 4e. Foreign key without NOT VALID
      if (stmt.action === 'ADD_FOREIGN_KEY' && !stmt.notValid) {
        const cname = stmt.constraintName ? `"${stmt.constraintName}" ` : '';
        const validateTarget = stmt.constraintName || '<constraint_name>';
        issues.push({
          rule: 'FOREIGN_KEY_WITHOUT_NOT_VALID',
          severity: 'HIGH',
          lockMode: 'SHARE ROW EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `Adding foreign key ${cname}on "${stmt.table}" locks both parent and child tables while validating existing rows.`,
          fix: `Append NOT VALID to the ADD CONSTRAINT ... FOREIGN KEY statement, then run ALTER TABLE ${stmt.table} VALIDATE CONSTRAINT ${validateTarget};.`
        });
      }

      // 4f. ADD UNIQUE without USING INDEX
      if (stmt.action === 'ADD_UNIQUE_CONSTRAINT' && !stmt.usingIndex) {
        const cname = stmt.constraintName ? `"${stmt.constraintName}" ` : '';
        issues.push({
          rule: 'ADD_UNIQUE_WITHOUT_USING_INDEX',
          severity: 'HIGH',
          lockMode: 'ACCESS EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `Adding UNIQUE constraint ${cname}on "${stmt.table}" builds an index inline while holding an ACCESS EXCLUSIVE lock, blocking all reads and writes.`,
          fix: `Build the index first with CREATE UNIQUE INDEX CONCURRENTLY idx_name ON ${stmt.table}(...); outside a transaction, then run ALTER TABLE ${stmt.table} ADD CONSTRAINT ... UNIQUE USING INDEX idx_name;.`
        });
      }

      // 4g. ADD PRIMARY KEY without USING INDEX
      if (stmt.action === 'ADD_PRIMARY_KEY' && !stmt.usingIndex) {
        const cname = stmt.constraintName ? `"${stmt.constraintName}" ` : '';
        issues.push({
          rule: 'ADD_PRIMARY_KEY_WITHOUT_USING_INDEX',
          severity: 'HIGH',
          lockMode: 'ACCESS EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `Adding PRIMARY KEY ${cname}on "${stmt.table}" builds an index inline and checks NOT NULL while holding an ACCESS EXCLUSIVE lock.`,
          fix: `Create a unique index concurrently (CREATE UNIQUE INDEX CONCURRENTLY ...), ensure NOT NULL safely, then run ALTER TABLE ${stmt.table} ADD CONSTRAINT ... PRIMARY KEY USING INDEX ...;.`
        });
      }

      // 4h. Destructive DROP COLUMN / RENAME COLUMN / RENAME TABLE
      if (stmt.action === 'DROP_COLUMN' || stmt.action === 'RENAME_COLUMN' || stmt.action === 'RENAME_TABLE') {
        issues.push({
          rule: 'BREAKING_SCHEMA_CHANGE',
          severity: 'HIGH',
          lockMode: 'ACCESS EXCLUSIVE',
          line: stmt.line,
          table: stmt.table,
          message: `${stmt.action} on "${stmt.table}" breaks running application instances during rolling deployments.`,
          fix: 'Split into Expand-and-Contract phases: stop reading/writing the old column or table in code first, deploy, then drop in a follow-up migration.'
        });
      }
    }

    // Rule 5: DROP TABLE / TRUNCATE TABLE (skip for newly created tables)
    if ((stmt.type === 'DROP_TABLE' || stmt.type === 'TRUNCATE_TABLE') && !stmt.isNewTable) {
      const targetName = stmt.table || stmt.target;
      issues.push({
        rule: `DESTRUCTIVE_${stmt.type}`,
        severity: 'CRITICAL',
        lockMode: 'ACCESS EXCLUSIVE',
        line: stmt.line,
        table: targetName,
        message: `${stmt.type.replace('_', ' ')} on "${targetName}" immediately destroys data and breaks active queries.`,
        fix: `Confirm all application references are removed in an earlier deployment before dropping "${targetName}".`
      });
    }
  }

  let maxRank = 0;
  for (const issue of issues) {
    const rank = SEVERITY_RANK[issue.severity] || 0;
    if (rank > maxRank) maxRank = rank;
  }

  const risk = Object.keys(SEVERITY_RANK).find((key) => SEVERITY_RANK[key] === maxRank) || 'SAFE';

  return {
    file: filename,
    status: issues.length === 0 ? 'SAFE' : 'UNSAFE',
    risk,
    summary: {
      totalStatements: meta.totalStatements,
      issueCount: issues.length,
      hasLockTimeout: meta.hasLockTimeout
    },
    issues
  };
}
