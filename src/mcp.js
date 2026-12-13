import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { auditSql } from './rules/analyzer.js';

const SERVER_INFO = {
  name: 'zero-ddl',
  version: '0.1.0'
};

const TOOLS = [
  {
    name: 'audit_sql_migration',
    description:
      'Audit raw SQL DDL statements or a .sql migration file for PostgreSQL/MySQL table locks, missing lock_timeout, full table rewrites, and zero-downtime expand-contract violations.',
    inputSchema: {
      type: 'object',
      properties: {
        sql: {
          type: 'string',
          description: 'Raw SQL DDL migration content to audit.'
        },
        filePath: {
          type: 'string',
          description: 'Optional path to a .sql file on disk (used if raw sql is omitted).'
        }
      }
    }
  }
];

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleRequest(req) {
  const { id, method, params } = req;

  // Notifications (no id) do not receive responses
  if (id === undefined || id === null) {
    return;
  }

  if (method === 'initialize') {
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO
      }
    });
    return;
  }

  if (method === 'ping') {
    sendMessage({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS }
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};

    if (toolName !== 'audit_sql_migration') {
      sendMessage({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` }
      });
      return;
    }

    try {
      let sqlContent = args.sql;
      let label = args.filePath || 'inline.sql';

      if (!sqlContent && args.filePath) {
        const resolved = path.resolve(process.cwd(), args.filePath);
        sqlContent = fs.readFileSync(resolved, 'utf8');
      }

      if (!sqlContent || typeof sqlContent !== 'string') {
        sendMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Provide either "sql" (raw SQL string) or "filePath" (.sql file path).' }]
          }
        });
        return;
      }

      const report = auditSql(sqlContent, label);
      sendMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(report, null, 2)
            }
          ]
        }
      });
    } catch (err) {
      sendMessage({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Audit failed: ${err.message}` }]
        }
      });
    }
    return;
  }

  sendMessage({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  });
}

export function startMcpServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      handleRequest(parsed);
    } catch {
      // Ignore malformed non-JSON lines on stdin
    }
  });
}
