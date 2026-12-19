import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { installSkill } from '../src/installer.js';

test('installSkill installs to antigravity, cursor, claude, and copies package.json with type=module', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zero-ddl-install-'));

  try {
    const installed = installSkill({
      targets: ['antigravity', 'cursor', 'claude'],
      globalInstall: false,
      cwd: tmpDir
    });

    assert.equal(installed.length, 3);
    assert.ok(installed.includes(path.join(tmpDir, '.agents', 'skills', 'zero-ddl')));
    assert.ok(installed.includes(path.join(tmpDir, '.cursor', 'skills', 'zero-ddl')));
    assert.ok(installed.includes(path.join(tmpDir, '.claude', 'skills', 'zero-ddl')));

    for (const dir of installed) {
      assert.ok(fs.existsSync(path.join(dir, 'SKILL.md')));
      assert.ok(fs.existsSync(path.join(dir, 'bin', 'zero-ddl.js')));
      assert.ok(fs.existsSync(path.join(dir, 'src', 'rules', 'analyzer.js')));

      const pkgPath = path.join(dir, 'package.json');
      assert.ok(fs.existsSync(pkgPath));
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      assert.equal(pkg.type, 'module');

      // Verify installed CLI can actually execute inside the copied directory
      const versionOut = execFileSync(process.execPath, ['bin/zero-ddl.js', '--version'], {
        cwd: dir,
        encoding: 'utf8'
      }).trim();
      assert.ok(versionOut.length > 0);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installSkill throws descriptive error for unknown target', () => {
  assert.throws(
    () => installSkill({ targets: ['unknown_ide'] }),
    /Unknown target "unknown_ide"/
  );
});

test('CLI supports --help, --version, and audit --json', () => {
  const helpOut = execFileSync(process.execPath, ['bin/zero-ddl.js', '--help'], {
    encoding: 'utf8'
  });
  assert.ok(helpOut.includes('zero-ddl'));
  assert.ok(helpOut.includes('npx zero-ddl'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zero-ddl-cli-'));
  try {
    const sqlPath = path.join(tmpDir, 'safe.sql');
    fs.writeFileSync(sqlPath, "SET lock_timeout = '2s';\nALTER TABLE users ADD COLUMN bio text;\n", 'utf8');

    const jsonOut = execFileSync(process.execPath, ['bin/zero-ddl.js', 'audit', sqlPath, '--json'], {
      encoding: 'utf8'
    });
    const parsed = JSON.parse(jsonOut);
    assert.equal(parsed.status, 'SAFE');
    assert.equal(parsed.risk, 'SAFE');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
