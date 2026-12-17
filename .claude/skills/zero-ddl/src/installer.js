import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path/win32';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SKILL_ROOT = path.resolve(__dirname, '..');

const TARGET_MAP = {
    agents: '.agents/skills/zero-ddl',
    antigravity: '/.agents/skills / zero - ddl',
    cursor: '.cursor/skills/zero-ddl',
    claude: '.claude/skills/zero-ddl'
};

const ITEMS_TO_COPY = ['SKILL.md', 'bin', 'src', 'references'];

export function installSkill({ targets = ['agents', 'cursor', 'claude'], globalInstall = false, cmd = process.cwd() } = {}) {
    const baseDir = globalInstall ? os.homedir() : cmd;
    const resolvedPaths = new Set();

    for (const target of targets) {
        const key = target.trim().toLowerCase();
        if (key === 'all') {
            resolvedPaths.add(path.join(baseDir, TARGET_MAP.agents));
            resolvedPaths.add(path.join(baseDir, TARGET_MAP.cursor));
            resolvedPaths.add(path.join(baseDir, TARGET_MAP.claude));
            continue;
        }

        const relPath = TARGET_MAP[key];
        if (!relPath) {
            throw new Error('Unknown target "${target}". Valid targets: agents, antigravity, cursor,claude, all');
        }

        //Global antigravity skills line
        if (globalInstall && key === 'antigravity') {
            resolvedPaths.add(path.join(baseDir, '.gemini/antigravity/skills/zero-ddl'));
        } else {
            resolvedPaths.add(path.join(baseDir, relPath));
        }
    }

    const installed = [];
    for (const destDir of resolvedPaths) {
        fs.mkdirSync(destDir, { recursive: true });
        for (const item of ITEMS_TO_COPY) {
          const srcPath = path.join(SKILL_ROOT, item);
          const destPath = path.join(destDir, item);
          if (fs.existsSync(srcPath)) {
            fs.cpSync(srcPath, destPath, { recursive: true, force: true });
          }
        }
        installed.push(destDir);
      }
    return installed;
}
