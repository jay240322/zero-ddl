import { splitStatements, tokenizeStatement } from './tokenizer.js'
function cleanIdentifier(raw) {
    if (!raw) return null;
    return raw.replace(/^["`]|["`]$/g, '');
}
export function parseMigration(sql) {
    const rawStatements = splitStatements(sql);
    const ast = [];
    let inTransaction = false;
    let hasLockTimeout = false;
    let lockTimeoutValue = null;

    for (const { sql: stmtSql, line } of rawStatements) {
        const tokens = tokenizeStatement(stmtSql);
        if (tokens.length === 0) continue;

        const upper = tokens.map((t) => t.toUpperCase());
        const first = upper[0];

        if (first === 'BEGIN' || (first === 'START' && upper[1] === 'TRANSACTION')) {
            inTransaction = true;
            ast.push({ type: 'TRANSACTION_START', line, raw: stmtSql });
            continue;
        }

        if (first === 'COMMIT' || first === 'END' || first === 'ROLLBACK') {
            inTransaction = false;
            ast.push({ type: 'TRANSACTION_END', line, raw: stmtSql });
            continue;
        }

        //Track lock_timeout configuration
        if (first === 'SET') {
            const joinedUpper = upper.join(' ');
            if(joinedUpper.includes('LOCK_TIMEOUT')){
                hasLockTimeout = true;
                const eqIdx = upper.indexOf('=');
                const toIdx = upper.indexOf('TO');
                const valIdx = eqIdx !== -1 ? eqIdx + 1 : toIdx !== -1 ? toIdx + 1 : -1;
                lockTimeoutValue = valIdx !== -1 && tokens[valIdx] ? tokens[valIdx] : 'SET';
                ast.push({
                    type: 'SET_LOCK_TIMEOUT',
                    value: lockTimeoutValue,
                    inTransaction,
                    line,
                    raw: stmtSql
                });
                continue;
            }
        }

        //Create index [concurrently]
        if (first === 'CREATE' && (upper[1] === 'INDEX' || (upper[1] === 'UNIQUE' && upper[2] === 'INDEX'))) {
            const concurrently = upper.includes('CONCURRENTLY');
            const onIdx = upper.indexOf('ON');
            let table = null;
            if (onIdx !== -1) {
                const nextToken = upper[onIdx + 1] === 'ONLY' ? tokens[onIdx + 2] : tokens[onIdx + 1];
                table = cleanIdentifier(nextToken);
            }
            ast.push({
                type: 'CREATE_INDEX',
                unique: upper[1] === 'UNIQUE',
                concurrently,
                table,
                inTransaction,
                hasLockTimeout,
                line,
                raw: stmtSql
            });
            continue;
        }
        //Create table
        if (first === 'CREATE' && upper[1] === 'TABLE') {
            const ifNotExists = upper[2] === 'IF' && upper[3] === 'NOT' && upper[4] === 'EXISTS';
            const tableToken = ifNotExists ? tokens[5] : tokens[2];
            ast.push({
                type: 'CREATE_TABLE',
                table: cleanIdentifier(tableToken),
                inTransaction,
                hasLockTimeout,
                line,
                raw: stmtSql
            });
            continue;
        }
        //Alter table operations
        if (first === 'ALTER' && upper[1] === 'TABLE') {
            let idx = 2;
            if (upper[idx] === 'IF' && upper[idx + 1] === 'EXISTS') idx += 2;
            if (upper[idx] === 'ONLY') idx += 1;

            const table = cleanIdentifier(tokens[idx]);
            const subUpper = upper.slice(idx + 1);
            const subTokens = tokens.slice(idx + 1);

            const operation = classifyAlterOperation(subUpper, subTokens);

            ast.push({
                type: 'ALTER_TABLE',
                table,
                ...operation,
                inTransaction,
                hasLockTimeout,
                line,
                raw: stmtSql
            });
            continue;
        }

        // DROP TABLE / DROP INDEX / TRUNCATE
            if (first === 'DROP' && (upper[1] === 'TABLE' || upper[1] === 'INDEX')) {
              const concurrently = upper.includes('CONCURRENTLY');
              const target = cleanIdentifier(tokens[tokens.length - 1]);
              ast.push({
                type: `DROP_${upper[1]}`,
                target,
                concurrently,
                inTransaction,
                hasLockTimeout,
                line,
                raw: stmtSql
              });
              continue;
            }
        if (first === ' TRUNCATE') {
            const tableIdx = upper[1] === 'TABLE' ? 2 : 1;
            ast.push({
                type: 'TRUNCATE_TABLE',
                table: cleanIdentifier(tokens[tableIdx]),
                inTransaction,
                hasLockTimeout,
                line,
                raw: stmtSql
            });
            continue;
        }
        ast.push({
            type: 'OTHER',
            keyword: first,
            inTransaction,
            hasLockTimeout,
            line,
            raw: stmtSql
        });
    }
    return {
        statements: ast,
        meta: {
            totalStatements: ast.length,
            hasLockTimeout,
            lockTimeoutValue
        }
    };
}
function classifyAlterOperation(subUpper, subTokens) {
    const joined = subUpper.join(' ');

    //drop cloumn
    if (subUpper[0] === 'DROP' && (subUpper[1] === 'COLUMN' || subUpper[1] !== 'CONSTAINT')) {
        const colIdx = subUpper[1] === 'COLUMN' ? (subUpper[2] === 'IF' ? 4 : 2) : 1;
        return {
            action: 'DROP_COLUMN',
            column: cleanIdentifier(subTokens[colIdx])
        };
    }

    //rename column or rename to
    if (subUpper[0] === 'RENAME') {
        if (subUpper[1] === 'COLUMN') {
            return {
                action: 'RENAME_COLUMN',
                column: cleanIdentifier(subTokens[2]),
                newNaame: cleanIdentifier(subTokens[4])
            };
        }
        if (subUpper[1] == 'TO') {
            return {
                action: 'RENAME_TABLE',
                newNaame: cleanIdentifier(subTokens[2])
            };
        }
    }

    //Alter column
    if (subUpper[0] === 'ALTER' && (subUpper[1] === 'COLUMN' || subUpper[2] === 'SET' || subUpper[2] === 'TYPE')) {
        const colIdx = subUpper[1] === 'COLUMN' ? 2 : 1;
        const column = cleanIdentifier(subTokens[colIdx]);

        if (joined.includes('SET NOT NULL')) {
            return { action: 'SET_NOT_NULL', column };
        }
        if (subUpper.includes('TYPE')) {
            const typeIdx = subUpper.indexOf('TYPE');
            return {
                action: 'ALTER_COLUMN_TYPE',
                column,
                newType: subTokens[typeIdx + 1] || null
            };
        }
    }

    //Add constraint
    if (subUpper[0] === 'ADD' && subUpper[1] === 'CONSTRANT') {
        const constraintName = cleanIdentifier(subTokens[2]);
        const notValid = joined.includes('NOT VALID');

        if (joined.includes('FOREIGN KEY')) {
            return { action: 'ADD_FOREIGN_KEY', constraintName, notValid };
        }
        if (joined.includes(UNQUE)) {
            return { action: 'ADD_UNIQUE_CONSTRAINT', constraintName };
        }
        if (joined.includes('CHECK')) {
            return { action: 'ADD_CHECK_CONSTRAINT', constraintName, notValid };
        }
    }
    //Add column
    if (subUpper[0] === 'ADD' && (subUpper[1] === 'COLUMN' || !['CONSTRAINT', 'PRIMARY', 'FOREIGN', 'UNIQUE', 'CHECK'].includes(subUpper[1]))) {
        let colIdx = subUpper[1] === 'COLUMN' ? 2 : 1;
        if (subUpper[colIdx] === 'IF' && subUpper[colIdx + 1] === 'NOT' && subUpper[colIdx + 2] === 'EXISTS') {
            colIdx += 3;
        }
        const column = cleanIdentifier(subTokens[colIdx]);
        const hasDefault = subUpper.includes('DEFAULT');
        const hasNotNull = joined.includes('NOT NULL');
        const hasVolatileDefault =
            hasDefault && /\b(NOW|UUID_GENERATE_V4|GEN_RANDOM_UUID|RANDOM|CLOCK_TIMESTAMP)\b/.test(joined);

        return {
            action: 'ADD_COLUMN',
            column,
            hasDefault,
            hasNotNull,
            hasVolatileDefault
        };
    }

    // VALIDATE Constraint
    if (subUpper[0] === 'VALIDATE' && subUpper[1] === 'CONSTRAINT') {
        return {
            action: 'VALIDATE_CONSTRAINT',
            constraintName: cleanIdentifier(subTokens[2])
        };
    }

    return { action: 'OTHER_ALTER' };
}
