import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCli, checkEmuArgs, finalCode, encodeArgs, decodeArgs, firebaseArgv, innerSpawn,
  parseResult, leftoverMessage, portsFor, parseLsof, portMessage, checkInterfaces,
  preSpawnCode, writeResult, relayInterrupt, relaySignals, shouldRelayAfterExit, groupHasProcesses,
} from '../../scripts/with-emulators.mjs';

test('a symlinked script directory still runs the CLI', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'with-emulators-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = path.join(dir, 'scripts');
  fs.symlinkSync(fileURLToPath(new URL('../../scripts/', import.meta.url)), link, 'dir');
  const result = spawnSync(process.execPath, [path.join(link, 'with-emulators.mjs'), 'unit'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /usage: node scripts\/with-emulators\.mjs/);
});

test('parseCli keeps every argument verbatim', () => {
  const args = ['tests/e2e/viewer-won.spec.js', '--project=webkit', '--grep', 'Won | Νίκος "x" $HOME', ''];
  assert.deepEqual(parseCli(['e2e', ...args]), { inner: false, mode: 'e2e', args });
});

test('parseCli reads the inner form', () => {
  assert.deepEqual(parseCli(['--inner', 'emu']), { inner: true, mode: 'emu', args: [] });
});

test('parseCli rejects a missing or unknown mode', () => {
  for (const argv of [[], ['unit'], ['--inner'], ['--inner', 'emu', 'extra']]) {
    assert.throws(() => parseCli(argv), /usage:/);
  }
});

const isFile = p => p !== 'tests/emulator/nope.test.js';

test('checkEmuArgs accepts existing test files', () => {
  checkEmuArgs([], isFile);
  checkEmuArgs(['tests/emulator/rules.test.js', '/abs/fail.test.js'], isFile);
});

test('checkEmuArgs names the bad argument', () => {
  for (const args of [
    ['--test-name-pattern=rules'],
    ['tests/emulator/rules.test.js', '--test-only'],
    ['tests/emulator/nope*.test.js'],
    ['js/accent.js'],
    ['tests/emulator/@(a|b).test.js'],
    ['tests\\emulator\\rules.test.js'],
    ['tests/unit/accent.test.js', 'tests/emulator/nope.test.js'],
  ]) {
    assert.throws(() => checkEmuArgs(args, isFile), err => err.message.includes(args.at(-1)));
  }
});

test('finalCode trusts the inner result, then the first signal', () => {
  const success = { signal: null, firebaseCode: 0, firebaseSignal: null, innerCode: 0 };
  assert.equal(finalCode(success), 0);
  assert.equal(finalCode({ ...success, innerCode: 1 }), 1);
  assert.equal(finalCode({ ...success, innerCode: null }), 1);
  assert.equal(finalCode({ ...success, firebaseCode: 3, innerCode: 3 }), 3);
  assert.equal(finalCode({ ...success, firebaseSignal: 'SIGKILL' }), 1);
  assert.equal(finalCode({ ...success, signal: 'SIGINT' }), 130);
  assert.equal(finalCode({ ...success, signal: 'SIGTERM' }), 143);
});

test('the inner step skips the runner with code 130 on any pre-spawn interrupt', () => {
  assert.equal(preSpawnCode(null, false), null);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    assert.equal(preSpawnCode(signal, false), 130);
  }
});

test('the interrupt marker alone skips a late runner with code 130', () => {
  assert.equal(preSpawnCode(null, true), 130);
});

test('the inner result write tolerates a removed directory only', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'with-emulators-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'result');
  writeResult(file, 130);
  assert.equal(fs.readFileSync(file, 'utf8'), '130');
  assert.throws(() => writeResult(dir, 130), { code: 'EISDIR' });
  fs.rmSync(dir, { recursive: true });
  writeResult(file, 130);
  assert.equal(fs.existsSync(dir), false);
});

test('after Firebase exits only an interrupted run with group members gets one more relay', () => {
  const pending = { signal: null, hasProcesses: true, relayed: false };
  assert.equal(shouldRelayAfterExit(pending), false);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    assert.equal(shouldRelayAfterExit({ ...pending, signal }), true);
    assert.equal(shouldRelayAfterExit({ ...pending, signal, hasProcesses: false }), false);
    assert.equal(shouldRelayAfterExit({ ...pending, signal, relayed: true }), false);
  }
});

test('the interrupt relay tolerates zombie and missing groups before and after exit', t => {
  let code = 'EPERM';
  t.mock.method(process, 'kill', (pid, signal) => {
    assert.equal(pid, -4242);
    assert.equal(signal, 'SIGINT');
    throw Object.assign(new Error(code), { code });
  });
  relayInterrupt(4242);
  code = 'ESRCH';
  relayInterrupt(4242);
  code = 'EINVAL';
  assert.throws(() => relayInterrupt(4242), { code: 'EINVAL' });
});

test('the signal listener reports an unexpected relay error and keeps the interrupt', t => {
  const listeners = new Map();
  t.mock.method(process, 'on', (signal, listener) => listeners.set(signal, listener));
  t.mock.method(fs, 'writeFileSync', () => {});
  t.mock.method(process, 'kill', () => {
    throw Object.assign(new Error('invalid signal'), { code: 'EINVAL' });
  });
  const errors = t.mock.method(console, 'error', () => {});
  const firstSignal = relaySignals({ pid: 4242, exitCode: null, signalCode: null }, 'marker');
  listeners.get('SIGINT')('SIGINT');
  assert.equal(firstSignal(), 'SIGINT');
  assert.deepEqual(errors.mock.calls.map(call => call.arguments), [
    ['Could not relay the interrupt: invalid signal'],
  ]);
});

test('the detached group is empty once its only child exits', async () => {
  const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], {
    detached: true, stdio: ['pipe', 'ignore', 'ignore'],
  });
  const exited = once(child, 'exit');
  try {
    await once(child, 'spawn');
    assert.equal(groupHasProcesses(child.pid), true);
  } finally {
    child.stdin.end();
    await exited;
  }
  assert.equal(groupHasProcesses(child.pid), false);
});

test('arguments survive the environment round trip', () => {
  const a = ['--grep', 'a|b', "it's", '"q"', 'Παπαδημητρόπουλος', 'two words', '', 'line\nbreak', '$(x)'];
  assert.deepEqual(decodeArgs(encodeArgs(a)), a);
  assert.deepEqual(decodeArgs(undefined), []);
  assert.throws(() => decodeArgs('{"a":1}'));
  assert.throws(() => decodeArgs('[1]'));
});

test('firebase gets a fixed inner command', () => {
  assert.deepEqual(firebaseArgv('e2e'), [
    'emulators:exec', '--only', 'firestore,auth', '--project', 'demo-scoretracker',
    'node scripts/with-emulators.mjs --inner e2e',
  ]);
  assert.deepEqual(firebaseArgv('emu'), [
    'emulators:exec', '--only', 'firestore,auth', '--project', 'demo-scoretracker',
    'node scripts/with-emulators.mjs --inner emu',
  ]);
});

test('e2e appends the arguments to playwright test', () => {
  assert.deepEqual(innerSpawn('e2e', []), { tool: 'playwright', argv: ['test'] });
  const args = ['tests/e2e/a.spec.js', '--project=webkit'];
  assert.deepEqual(innerSpawn('e2e', args), { tool: 'playwright', argv: ['test', ...args] });
});

test('emu runs the named files, or every file', () => {
  assert.deepEqual(innerSpawn('emu', []), {
    tool: 'node', argv: ['--test', '--test-concurrency=1', 'tests/emulator/**/*.test.js'],
  });
  const args = ['tests/emulator/rules.test.js', './tests/emulator/repo.test.js'];
  assert.deepEqual(innerSpawn('emu', args), {
    tool: 'node', argv: ['--test', '--test-concurrency=1', ...args],
  });
});

test('parseResult accepts only an exit code', () => {
  assert.equal(parseResult('0'), 0);
  assert.equal(parseResult('1\n'), 1);
  assert.equal(parseResult('255'), 255);
  for (const text of [null, '', 'x', '256', ' 0', '1\n\n']) {
    assert.equal(parseResult(text), null);
  }
});

const firestore = { port: 8080, use: 'Firestore emulator' };
const holder = 'java (pid 4242)';
const lsof = 'lsof -nP -iTCP:8080 -sTCP:LISTEN';

test('a leftover port says so without stopping it', () => {
  const message = leftoverMessage(firestore, holder);
  for (const part of ['8080', holder, '4 s', lsof]) {
    assert.ok(message.includes(part));
  }
});

test('ports per mode', () => {
  assert.deepEqual(portsFor('e2e').map(p => p.port), [8080, 9099, 4173]);
  assert.deepEqual(portsFor('emu').map(p => p.port), [8080, 9099]);
});

test('a wildcard listener is detected after loopback closes', async () => {
  const calls = [];
  const code = await checkInterfaces(async host => {
    calls.push(host);
    if (!host) return 'EADDRINUSE';
    await Promise.resolve();
    calls.push('closed');
    return null;
  });
  assert.deepEqual(calls, ['127.0.0.1', 'closed', undefined]);
  assert.equal(code, 'EADDRINUSE');
});

test('a loopback error stops the port check', async () => {
  const code = await checkInterfaces(async host => {
    assert.equal(host, '127.0.0.1');
    return 'EADDRINUSE';
  });
  assert.equal(code, 'EADDRINUSE');
});

test('a port is free when both probes succeed', async () => {
  const hosts = [];
  const code = await checkInterfaces(async host => {
    hosts.push(host);
    return null;
  });
  assert.deepEqual(hosts, ['127.0.0.1', undefined]);
  assert.equal(code, null);
});

test('parseLsof names the first listener', () => {
  assert.equal(parseLsof('p4242\ncjava\np77\ncnode\n'), holder);
  assert.equal(parseLsof(''), null);
});

test('a taken port says what holds it and how to look', () => {
  const message = portMessage(firestore, 'EADDRINUSE', holder);
  for (const part of ['8080', 'Firestore emulator', holder, lsof, 'npm run dev']) {
    assert.ok(message.includes(part));
  }
  assert.ok(portMessage(firestore, 'EADDRINUSE', null).includes(lsof));
});

test('a sandbox says the controller runs the suite', () => {
  const message = portMessage(firestore, 'EPERM', null);
  assert.ok(message.includes('8080'));
  assert.ok(message.includes('controller'));
  assert.ok(!message.includes('lsof'));
});
