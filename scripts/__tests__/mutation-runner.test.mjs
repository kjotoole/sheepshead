import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_TEST_GROUPS,
  runMutationTestGroups,
  runNodeTestGroup,
} from '../run-mutation-tests.mjs';

test('DEFAULT_TEST_GROUPS isolates engine/utils and server suites with bounded timeouts', () => {
  assert.equal(DEFAULT_TEST_GROUPS.length, 2);
  assert.equal(DEFAULT_TEST_GROUPS[0].name, 'engine-utils');
  assert.equal(DEFAULT_TEST_GROUPS[1].name, 'server');
  for (const group of DEFAULT_TEST_GROUPS) {
    assert.ok(group.files.length > 0);
    assert.ok(group.timeoutMs > group.testTimeoutMs);
  }
});

test('runNodeTestGroup exits 0 for passing tests and fast-fails on failing groups', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-mut-runner-'));
  try {
    const passFile = path.join(tmpDir, 'pass.test.mjs');
    const failFile = path.join(tmpDir, 'fail.test.mjs');
    const markerFile = path.join(tmpDir, 'should-not-run.marker');
    const markerWriter = path.join(tmpDir, 'writer.test.mjs');

    fs.writeFileSync(
      passFile,
      "import test from 'node:test'; import assert from 'node:assert/strict'; test('ok', () => assert.equal(1, 1));\n",
    );
    fs.writeFileSync(
      failFile,
      "import test from 'node:test'; import assert from 'node:assert/strict'; test('fail', () => assert.equal(1, 2));\n",
    );
    fs.writeFileSync(
      markerWriter,
      `import test from 'node:test'; import fs from 'node:fs'; test('write', () => fs.writeFileSync(${JSON.stringify(markerFile)}, 'ran'));\n`,
    );

    const passRes = await runNodeTestGroup([passFile], { stdio: 'ignore' });
    assert.deepEqual(passRes, { code: 0, timedOut: false });

    const groupRes = await runMutationTestGroups(
      [
        { name: 'pass', files: [passFile], timeoutMs: 5_000, testTimeoutMs: 3_000 },
        { name: 'fail', files: [failFile], timeoutMs: 5_000, testTimeoutMs: 3_000 },
        { name: 'never', files: [markerWriter], timeoutMs: 5_000, testTimeoutMs: 3_000 },
      ],
      { stdio: 'ignore' },
    );
    assert.equal(groupRes.exitCode !== 0, true);
    assert.equal(groupRes.timedOut, false);
    assert.equal(groupRes.failedGroupIndex, 1);
    assert.equal(fs.existsSync(markerFile), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runNodeTestGroup kills synchronous infinite loops cleanly without taskkill', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-mut-loop-'));
  try {
    const loopFile = path.join(tmpDir, 'loop.test.mjs');
    fs.writeFileSync(loopFile, 'while (true) {}\n');

    const t0 = Date.now();
    const res = await runNodeTestGroup([loopFile], {
      timeoutMs: 400,
      testTimeoutMs: 200,
      stdio: 'ignore',
    });
    const elapsed = Date.now() - t0;

    assert.deepEqual(res, { code: 124, timedOut: true });
    assert.ok(elapsed < 2_500, `Expected watchdog kill in <2.5s, got ${elapsed}ms`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runNodeTestGroup exits promptly with dangling timer handles via --test-force-exit', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-mut-handle-'));
  try {
    const handleFile = path.join(tmpDir, 'handle.test.mjs');
    fs.writeFileSync(
      handleFile,
      "import test from 'node:test'; import assert from 'node:assert/strict'; test('dangling timer', () => { setInterval(() => {}, 60_000); assert.equal(1, 1); });\n",
    );

    const t0 = Date.now();
    const res = await runNodeTestGroup([handleFile], {
      timeoutMs: 5_000,
      testTimeoutMs: 3_000,
      stdio: 'ignore',
    });
    const elapsed = Date.now() - t0;

    assert.deepEqual(res, { code: 0, timedOut: false });
    assert.ok(elapsed < 2_500, `Expected force-exit in <2.5s, got ${elapsed}ms`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
