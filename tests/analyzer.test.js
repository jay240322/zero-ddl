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
