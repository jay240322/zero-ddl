// Zero-dependency SQL Lexer & Statement Splitter


export function splitStatements(sql) {
  const statements = [];
  let current = '';
  let line = 1;
  let startLine = 1;
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Track starting line of non-whitespace content
    if (current.trim().length === 0 && !/\s/.test(ch)) {
      startLine = line;
    }

    // 1. Single-line comment
    if (ch === '-' && next === '-') {
      while (i < len && sql[i] !== '\n') {
        i++;
      }
      continue;
    }

    // 2. Multi-line block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) {
        if (sql[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }

    // 3. Single-quoted string literal ('...')
    if (ch === "'") {
      current += ch;
      i++;
      while (i < len) {
        if (sql[i] === '\n') line++;
        current += sql[i];
        if (sql[i] === "'" && sql[i + 1] === "'") {
          current += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // 4. Double-quoted identifier ("...")
    if (ch === '"') {
      current += ch;
      i++;
      while (i < len) {
        if (sql[i] === '\n') line++;
        current += sql[i];
        if (sql[i] === '"' && sql[i + 1] === '"') {
          current += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // 5. PostgreSQL dollar-quoted string ($$...$$ or $tag$...$tag$)
    if (ch === '$') {
      const tagMatch = sql.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        current += tag;
        i += tag.length;
        while (i < len) {
          if (sql.startsWith(tag, i)) {
            current += tag;
            i += tag.length;
            break;
          }
          if (sql[i] === '\n') line++;
          current += sql[i];
          i++;
        }
        continue;
      }
    }

    // 6. Statement terminator (;)
    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed.length > 0) {
        statements.push({
          sql: trimmed,
          line: startLine
        });
      }
      current = '';
      i++;
      continue;
    }

    if (ch === '\n') line++;
    current += ch;
    i++;
  }

  // Catch trailing statement without a semicolon
  const trailing = current.trim();
  if (trailing.length > 0) {
    statements.push({
      sql: trailing,
      line: startLine
    });
  }

  return statements;
}

export function tokenizeStatement(stmtSql) {
  const tokens = [];
  const identPart = /(?:"[^"]*(?:""[^"]*)*"|`[^`]*`|[A-Za-z_][A-Za-z0-9_$]*)/.source;
  const regex = new RegExp(
    `'[^']*(?:''[^']*)*'|\\$[A-Za-z0-9_]*\\$[\\s\\S]*?\\$[A-Za-z0-9_]*\\$|${identPart}(?:\\s*\\.\\s*${identPart})*|[0-9]+(?:\\.[0-9]+)?|[(),=<>!]+`,
    'g'
  );
  let match;
  while ((match = regex.exec(stmtSql)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}