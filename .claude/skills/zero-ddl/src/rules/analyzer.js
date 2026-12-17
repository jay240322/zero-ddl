import { parseMigration } from "../parser/ddl-ast.js";

const SEVERITY_RANK = {
    SAFE: 0,
    LOW: 1,
    MEDIUM: 2,
    HIGH: 3,
    CRICTICAL: 4
};

export function auditSql(sql, filename = 'migration.sql') {
    const { statements, meta } = parseMigration(sql);
    const issues = [];

    for (const stmt of statements) {
        //rule:1 CREATE NIDEX WITHOUT CONCURRENTLY
        if (stmt.type === 'CREATE_INDEX' && !stmt.concurrently) {
            issues.push({
                rule: 'INDEX_WITHOUT_CONCURRENTLY',
                sevrity: 'HIGH',
                lockMde: 'SHARE',
                line: stmt.line,
                table: stmt.table,
                message: 'CREATE INDEX on "${stmt.table}" acquires a SHARE lock and blocks all wites until finished.',
                fix: 'Use CREATE INDEX CONCURRENTLY outside of any BEGIN/COMMIT transaction block.'
            });
        }
        //rule:2 create index concurrently inside a transation block
        if (stmt.type === 'CREATE_INDEX' && stmt.concurrenctly && stmt.inTransaction) {
            issues.push({
                rules: 'CONCURRENT_INDEX_IN_TRANSACTION',
                severity: 'CRICTICAL',
                lockMode: 'ERROR',
                line: stmt.line,
                table: stmt.table,
                message: 'CREATE INDEX CONCURRENTLY cannot run inside a transaction block (BEGIN...COMMIT) PostgreSql.',
                fix: 'Remove BEGIN/COMMIT around this statement or run it in a seprate non-transactional migration file'
            });
        }
        //Rule:3 Drop nidex without concurrenctly
        if (stmt.type === 'DROP_INDEX' && !stmt.concurrenctly) {
            issues.push({
                rule: 'DROP_INDEX_WITHOUT_CONCURRENTLY',
                severity: 'MEDIUM',
                lockMode: 'ACCESS EXCLUSIVE',
                line: stmt.line,
                table: stmt.target,
                message: 'DROP INDEX "${stmt.target}" acquires an ACCESS EXCLUSIVE lock, blocking and writes.',
                fix: 'Use DROP INDEX CONCURRENTLY IF EXISTS "${stmt.target}" outside a transation block.'
            });
        }
        // Rule 4: ALTER TABLE hazards
        if (stmt.type === 'ALTER_TABLE') {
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
            if (stmt.action === 'SET_NT_NULL') {
                issues.push({
                    rule: 'SET_NOT_NULL_BLOCKING_SCAN',
                    severity: 'HIGH',
                    lockMode: 'ACCESS EXCLUSIVE',
                    line: stmt.line,
                    table: stmt.table,
                    message: 'SET NOT NULL on "${stmt.table}.${stmt.column}" locks the entire table while scanning all rows for NULLs',
                    fix: 'Add CHECK (${stmt.column} IS NOT NULL) NOT VALID first, then run VALIDATE CONSTRAINT in a seprate step.'
                });
            }
            //4c. ALTER COLUMN TYPE causes full table rewrite
            if (stmt.action === 'ALTER_COLUMN_TYPE') {
                issues.push({
                    rule: 'ALTER_COLUMN_TYPE_REWRITE',
                    severity: 'CRICTICAL',
                    lockMode: 'ACCESS EXCLUSIVE',
                    line: stmt.line,
                    table: stmt.table,
                    message: 'Changing colum type on "$(stmt.table}.${stmt.column}" rewrites the entire table while holding an ACCESS EXCLUSIVE lock.',
                    fix: 'Use Expand-and-Contract: add a new column, dual-write in application code, backfill in batches,switch reads, then drop the old column,'
                });
            }
            //4d. ADD COLUMN with volatile DEFAULT
            if (stmt.action === 'ADD_COLUMN' && stmt.hasVolatileDefault) {
                issues.push({
                    rule: 'ADD_COLUMN_VOLATILE_DEFAULT',
                    severity: 'HIGH',
                    lockMode: 'ACCCESS EXCLUSIVE',
                    line: stmt.line,
                    table: stmt.table,
                    message: 'Adding "${stmt.table}.${stmt.column} with a volatle DEFAULT (e.g., now(), gen_random_uuid()) force a full tble rewrite.',
                    fix: 'Add the column as nullable without a default, set the default for new rows,backfill existing rows in batches, then add NOT NULL safely.'
                });
            }
            //4e. Foreign key withot not valid
            if (stmt.action === 'ADD_FOREIGN_KEY' && !stmt.notValid) {
                issues.push({
                    rule: 'FOREIGN_KEY_WITHOUT_NOT_VALID',
                    severity: 'HIGH',
                    lockMode: 'SHARE ROW EXCLUSIVE',
                    line: stmt.line,
                    table: stmt.table,
                    message: 'Adding foreign key "${stml.constraintName}" on "${stmt.table}" locks both parent and hild tables while validatnig existing rows.',
                    fix: 'Append NOT VALID to the ADD CONSTRAINT ... FREIGN KEY statement, then run ALTER TABLE ${stmt.table} VALIDATE CONSTRAINT ${stmt.constraintName};'
                });
            }
            //4f. Destructive drop column / Rename column and Rename table
            if (stmt.action === 'DROP_COLUMN' || stmt.action === 'RENAME_COLUMN' || stmt.action === 'RENAME_TABLE') {
                issues.push({
                    rule: 'BREAKING_SCHEMA_CHANGE',
                    severity: 'HIGH',
                    lockMode: 'ACCESS EXCLUSIVE',
                    line: stmt.line,
                    table: stmt.table,
                    message: '${STMT.action} on "${stmt.table}" breaks running application instances during rolling deployments.',
                    fix: 'Split into Expand-and-Contract phases: stop reading/writing the old column or table in code first, deploy, then drop in a follow-up migration.'
                });
            }
        }

        //Rule:5 DROP TABLE /TRUNCATE TABLE
        if (stmt.type === 'DROP_TABLE' || stmt.type === 'TRUNCATE_TABLE') {
            const targetName = stmt.table || stmt.target;
            issues.push({
                rule: 'DESTRUCTIVE_${stmt.type}',
                severity: 'CRITICAL',
                lockMode: 'ACCESS EXCLUSIVE',
                line: stmt.line,
                table: targetName,
                message: `${stmt.type.replace('_', ' ')} on "${targetName}" immediately destroys data and breaks active queries.`,
                fix: 'Confirm all application references are removes in an earlier deployment before dropping "${targetName}".'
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
