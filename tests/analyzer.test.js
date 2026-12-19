import test from 'node:test';
import assert from 'node:assert/strict';
import { splitStatements } from '../src/parser/tokenizer.js';
import { auditSql } from '../src/rules/analyzer.js';

test('splitStatements strips comments and preserves dollar-quoted blocks', () => {
  const sql = `
    -- Create helper function
    CREATE FUNCTION demo() RETURNS void AS $$
    BEGIN
      PERFORM 1;
    END;
    $$ LANGUAGE plpgsql;
    /* Block comment */
    SELECT 1;
  `;

  const statements = splitStatements(sql);
  assert.equal(statements.length, 2);
  assert.ok(statements[0].sql.startsWith('CREATE FUNCTION'));
  assert.equal(statements[1].sql, 'SELECT 1');
});

test('flags non-concurrent CREATE INDEX and missing lock_timeout', () => {
  const sql = `
    BEGIN;
    CREATE INDEX idx_users_email ON users(email);
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
    COMMIT;
  `;

  const report = auditSql(sql, 'unsafe.sql');
  const rules = report.issues.map((issue) => issue.rule);

  assert.equal(report.status, 'UNSAFE');
  assert.equal(report.risk, 'HIGH');
  assert.ok(rules.includes('INDEX_WITHOUT_CONCURRENTLY'));
  assert.ok(rules.includes('MISSING_LOCK_TIMEOUT'));
  assert.ok(rules.includes('SET_NOT_NULL_BLOCKING_SCAN'));
});

test('flags CREATE INDEX CONCURRENTLY inside a transaction as CRITICAL', () => {
  const sql = `
    BEGIN;
    CREATE INDEX CONCURRENTLY idx_orders_user ON orders(user_id);
    COMMIT;
  `;

  const report = auditSql(sql, 'tx_index.sql');
  assert.equal(report.status, 'UNSAFE');
  assert.equal(report.risk, 'CRITICAL');
  assert.ok(
    report.issues.some((issue) => issue.rule === 'CONCURRENT_INDEX_IN_TRANSACTION')
  );
});

test('passes safe concurrent index and validated constraints with lock_timeout', () => {
  const sql = `
    SET lock_timeout = '2s';
    CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_email ON users(email);
    ALTER TABLE orders ADD CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id) NOT VALID;
    ALTER TABLE orders VALIDATE CONSTRAINT fk_user;
  `;

  const report = auditSql(sql, 'safe.sql');
  assert.equal(report.status, 'SAFE');
  assert.equal(report.risk, 'SAFE');
  assert.equal(report.issues.length, 0);
});

test('flags ALTER COLUMN TYPE as CRITICAL rewrite', () => {
  const sql = `
    SET lock_timeout = '2s';
    ALTER TABLE users ALTER COLUMN age TYPE bigint;
  `;

  const report = auditSql(sql, 'rewrite.sql');
  assert.equal(report.status, 'UNSAFE');
  assert.equal(report.risk, 'CRITICAL');
  assert.ok(
    report.issues.some((issue) => issue.rule === 'ALTER_COLUMN_TYPE_REWRITE')
  );
});

test('flags destructive DROP COLUMN and DROP TABLE', () => {
  const sql = `
    SET lock_timeout = '2s';
    ALTER TABLE users DROP COLUMN legacy_token;
    DROP TABLE old_sessions;
  `;

  const report = auditSql(sql, 'breaking.sql');
  const rules = report.issues.map((issue) => issue.rule);

  assert.equal(report.status, 'UNSAFE');
  assert.equal(report.risk, 'CRITICAL');
  assert.ok(rules.includes('BREAKING_SCHEMA_CHANGE'));
  assert.ok(rules.includes('DESTRUCTIVE_DROP_TABLE'));
});

test('flags TRUNCATE and TRUNCATE TABLE as CRITICAL', () => {
  const sql = `
    TRUNCATE audit_logs;
    TRUNCATE TABLE temp_events;
  `;

  const report = auditSql(sql, 'truncate.sql');
  assert.equal(report.status, 'UNSAFE');
  assert.equal(report.risk, 'CRITICAL');
  assert.equal(
    report.issues.filter((issue) => issue.rule === 'DESTRUCTIVE_TRUNCATE_TABLE').length,
    2
  );
});

test('flags FOREIGN KEY without NOT VALID and does not flag DROP CONSTRAINT as DROP COLUMN', () => {
  const sql = `
    SET lock_timeout = '2s';
    ALTER TABLE orders ADD CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id);
    ALTER TABLE orders DROP CONSTRAINT IF EXISTS fk_old;
  `;

  const report = auditSql(sql, 'constraints.sql');
  const rules = report.issues.map((issue) => issue.rule);

  assert.equal(report.status, 'UNSAFE');
  assert.ok(rules.includes('FOREIGN_KEY_WITHOUT_NOT_VALID'));
  assert.ok(!rules.includes('BREAKING_SCHEMA_CHANGE'));
});

test('flags ADD UNIQUE and ADD PRIMARY KEY without USING INDEX, passes with USING INDEX', () => {
  const unsafeSql = `
    SET lock_timeout = '2s';
    ALTER TABLE users ADD CONSTRAINT uq_users_email UNIQUE (email);
    ALTER TABLE users ADD UNIQUE (username);
    ALTER TABLE users ADD CONSTRAINT pk_users PRIMARY KEY (id);
    ALTER TABLE users ADD PRIMARY KEY (id);
  `;

  const unsafeReport = auditSql(unsafeSql, 'unique_pk_unsafe.sql');
  const uniqueIssues = unsafeReport.issues.filter((i) => i.rule === 'ADD_UNIQUE_WITHOUT_USING_INDEX');
  const pkIssues = unsafeReport.issues.filter((i) => i.rule === 'ADD_PRIMARY_KEY_WITHOUT_USING_INDEX');
  assert.equal(uniqueIssues.length, 2);
  assert.equal(pkIssues.length, 2);

  const safeSql = `
    SET lock_timeout = '2s';
    CREATE UNIQUE INDEX CONCURRENTLY idx_users_email ON users(email);
    ALTER TABLE users ADD CONSTRAINT uq_users_email UNIQUE USING INDEX idx_users_email;
    ALTER TABLE users ADD CONSTRAINT pk_users PRIMARY KEY USING INDEX idx_users_pk;
  `;

  const safeReport = auditSql(safeSql, 'unique_pk_safe.sql');
  assert.equal(safeReport.status, 'SAFE');
  assert.equal(safeReport.issues.length, 0);
});

test('handles quoted schema-qualified identifiers properly', () => {
  const sql = `
    SET lock_timeout = '2s';
    ALTER TABLE "public"."users" ADD COLUMN bio text;
    ALTER TABLE "my_schema"."orders" ALTER COLUMN total TYPE bigint;
    CREATE INDEX idx_items_name ON "public"."items"(name);
  `;

  const report = auditSql(sql, 'quoted.sql');
  assert.equal(report.status, 'UNSAFE');
  assert.ok(
    report.issues.some(
      (i) => i.rule === 'ALTER_COLUMN_TYPE_REWRITE' && i.table === 'my_schema.orders'
    )
  );
  assert.ok(
    report.issues.some(
      (i) => i.rule === 'INDEX_WITHOUT_CONCURRENTLY' && i.table === 'public.items'
    )
  );
  assert.ok(!report.issues.some((i) => i.rule === 'MISSING_LOCK_TIMEOUT'));
});

test('resets lock_timeout on COMMIT and ROLLBACK', () => {
  const commitSql = `
    BEGIN;
    SET LOCAL lock_timeout = '2s';
    ALTER TABLE users ADD COLUMN a text;
    COMMIT;
    ALTER TABLE users ADD COLUMN b text;
  `;
  const commitReport = auditSql(commitSql, 'commit_reset.sql');
  assert.equal(commitReport.issues.length, 1);
  assert.equal(commitReport.issues[0].rule, 'MISSING_LOCK_TIMEOUT');
  assert.equal(commitReport.issues[0].line, 6);

  const rollbackSql = `
    BEGIN;
    SET lock_timeout = '2s';
    ALTER TABLE users ADD COLUMN a text;
    ROLLBACK;
    ALTER TABLE users ADD COLUMN b text;
  `;
  const rollbackReport = auditSql(rollbackSql, 'rollback_reset.sql');
  assert.equal(rollbackReport.issues.length, 1);
  assert.equal(rollbackReport.issues[0].rule, 'MISSING_LOCK_TIMEOUT');
});

test('does not warn on DEFAULT now() but flags truly volatile defaults', () => {
  const safeSql = `
    SET lock_timeout = '2s';
    ALTER TABLE users ADD COLUMN created_at timestamptz DEFAULT now();
  `;
  const safeReport = auditSql(safeSql, 'now_default.sql');
  assert.equal(safeReport.status, 'SAFE');
  assert.equal(safeReport.issues.length, 0);

  const unsafeSql = `
    SET lock_timeout = '2s';
    ALTER TABLE users ADD COLUMN token uuid DEFAULT gen_random_uuid();
  `;
  const unsafeReport = auditSql(unsafeSql, 'volatile_default.sql');
  assert.equal(unsafeReport.status, 'UNSAFE');
  assert.ok(unsafeReport.issues.some((i) => i.rule === 'ADD_COLUMN_VOLATILE_DEFAULT'));
});

test('skips lock/rewrite warnings for newly created tables but still flags CONCURRENTLY in tx', () => {
  const safeNewTableSql = `
    CREATE TABLE "public"."events" (
      id bigint,
      email text
    );
    CREATE INDEX idx_events_email ON "public"."events"(email);
    ALTER TABLE "public"."events" ALTER COLUMN email SET NOT NULL;
    ALTER TABLE "public"."events" ADD CONSTRAINT pk_events PRIMARY KEY (id);
  `;
  const safeReport = auditSql(safeNewTableSql, 'new_table.sql');
  assert.equal(safeReport.status, 'SAFE');
  assert.equal(safeReport.issues.length, 0);

  const txConcurrentSql = `
    BEGIN;
    CREATE TABLE events (id bigint);
    CREATE INDEX CONCURRENTLY idx_events_id ON events(id);
    COMMIT;
  `;
  const txReport = auditSql(txConcurrentSql, 'new_table_tx.sql');
  assert.equal(txReport.status, 'UNSAFE');
  assert.equal(txReport.risk, 'CRITICAL');
  assert.ok(txReport.issues.some((i) => i.rule === 'CONCURRENT_INDEX_IN_TRANSACTION'));
});
