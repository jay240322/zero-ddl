#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditSql } from '../src/rules/analyzer.js';
import { startMcpServer } from '../src/mcp.js';
import { installSkill } from '../src/installer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
const command = args[0];

function getVersion() {
  try {
    const pkgPath = path.resolve(__dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function printUsage() {
  console.log(`
zero-ddl v${getVersion()} — Zero-Downtime Database Migration Auditor & Agent Skill

Usage:
  zero-ddl audit <file.sql> [--json]                                        Audit a SQL migration file for lock & downtime hazards
  zero-ddl install [--target agents,antigravity,cursor,claude,all] [--global]  Install SKILL.md into IDE/agent skill directories
  zero-ddl mcp                                                              Start stdio MCP server for Claude Desktop / MCP clients
  zero-ddl --version                                                        Show version
  zero-ddl --help                                                           Show this help message

One-command usage via npx:
  npx zero-ddl audit migrations/001.sql
  npx zero-ddl install --target all --global
`);
}

if (!command || command === '--help' || command === '-h') {
  printUsage();
  process.exit(0);
}

if (command === '--version' || command === '-v') {
  console.log(getVersion());
  process.exit(0);
}

if (command === 'audit') {
  const targetFile = args.slice(1).find((a) => !a.startsWith('-'));
  const jsonOutput = args.includes('--json');

  if (!targetFile) {
    console.error('Error: Please provide a path to a .sql migration file.');
    process.exit(1);
  }

  let sql;
  let label = targetFile;
  if (targetFile === '-') {
    sql = fs.readFileSync(0, 'utf8');
    label = 'stdin.sql';
  } else {
    const resolvedPath = path.resolve(process.cwd(), targetFile);
    if (!fs.existsSync(resolvedPath)) {
      console.error(`Error: File not found at ${resolvedPath}`);
      process.exit(1);
    }
    sql = fs.readFileSync(resolvedPath, 'utf8');
  }

  const result = auditSql(sql, label);

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`\nFile:   ${result.file}`);
    console.log(`Status: ${result.status} (Risk: ${result.risk})`);
    console.log(`Issues: ${result.summary.issueCount}\n`);

    for (const issue of result.issues) {
      console.log(`[${issue.severity}] ${issue.rule} (Line ${issue.line})`);
      console.log(`  Problem: ${issue.message}`);
      console.log(`  Fix:     ${issue.fix}\n`);
    }
  }

  process.exit(result.status === 'SAFE' ? 0 : 1);
} else if (command === 'install') {
  const globalInstall = args.includes('--global') || args.includes('-g');
  const targetFlagIdx = args.findIndex((a) => a === '--target' || a === '-t');
  const rawTargets = targetFlagIdx !== -1 && args[targetFlagIdx + 1]
    ? args[targetFlagIdx + 1].split(',')
    : ['all'];

  try {
    const installedPaths = installSkill({ targets: rawTargets, globalInstall });
    console.log('\nInstalled zero-ddl Agent Skill to:');
    for (const p of installedPaths) {
      console.log(`  - ${p}`);
    }
    console.log('');
    process.exit(0);
  } catch (err) {
    console.error(`Install error: ${err.message}`);
    process.exit(1);
  }
} else if (command === 'mcp') {
  startMcpServer();
} else {
  console.error(`Unknown command: ${command}`);
  printUsage();
  process.exit(1);
}
