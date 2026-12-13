import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const ARGS_ENV = 'WITH_EMULATORS_ARGS';
export const RESULT_ENV = 'WITH_EMULATORS_RESULT';
export const INTERRUPTED_ENV = 'WITH_EMULATORS_INTERRUPTED';

export function parseCli(argv) {
  const inner = argv[0] === '--inner';
  const [mode, ...args] = inner ? argv.slice(1) : argv;
  if ((mode !== 'e2e' && mode !== 'emu') || (inner && args.length)) {
    throw new Error('usage: node scripts/with-emulators.mjs <e2e|emu> [args…]');
  }
  return { inner, mode, args };
}

export function checkEmuArgs(args, isFile) {
  for (const arg of args) {
    if (arg.startsWith('-')) throw new Error(`test:emu takes test file paths only: ${arg}`);
    if (/[^a-zA-Z0-9_./-]/.test(arg)) throw new Error(`plain file paths only: ${arg}`);
    if (!arg.endsWith('.test.js')) throw new Error(`not a test file: ${arg}`);
    if (!isFile(arg)) throw new Error(`no such test file: ${arg}`);
  }
}

export function finalCode({ signal, firebaseCode, firebaseSignal, innerCode }) {
  if (signal) return 128 + os.constants.signals[signal];
  if (firebaseSignal) return 1;
  if (firebaseCode !== 0) return firebaseCode;
  // Firebase can exit 0 when shutdown wins the race with a failing script.
  return innerCode ?? 1;
}

export function parseResult(text) {
  if (text === null || !/^[0-9]{1,3}\n?$/.test(text)) return null;
  const code = Number(text);
  return code <= 255 ? code : null;
}

export function encodeArgs(args) {
  return JSON.stringify(args);
}

export function decodeArgs(value) {
  if (value === undefined) return [];
  const args = JSON.parse(value);
  if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string')) {
    throw new Error(`${ARGS_ENV} must be a JSON array of strings`);
  }
  return args;
}

export function firebaseArgv(mode) {
  return [
    'emulators:exec', '--only', 'firestore,auth', '--project', 'demo-scoretracker',
    'node scripts/with-emulators.mjs --inner ' + mode,
  ];
}

export function innerSpawn(mode, args) {
  if (mode === 'e2e') return { tool: 'playwright', argv: ['test', ...args] };
  const files = args.length ? args : ['tests/emulator/**/*.test.js'];
  return { tool: 'node', argv: ['--test', '--test-concurrency=1', ...files] };
}

export function portsFor(mode) {
  const ports = [
    { port: 8080, use: 'Firestore emulator' },
    { port: 9099, use: 'Auth emulator' },
  ];
  if (mode === 'e2e') ports.push({ port: 4173, use: 'Playwright web server (scripts/serve.mjs)' });
  return ports;
}

export function parseLsof(output) {
  const match = /^p(\d+)\nc(.+)$/m.exec(output);
  return match ? `${match[2]} (pid ${match[1]})` : null;
}

function listenerInfo(port, holder) {
  const owner = holder ? ` by ${holder}` : '';
  return `${owner}. Check with lsof -nP -iTCP:${port} -sTCP:LISTEN`;
}

export function portMessage({ port, use }, code, holder) {
  const label = `Port ${port} (${use})`;
  if (code === 'EPERM' || code === 'EACCES') {
    return `${label}: ${code}. This environment can't open ports (sandbox). ` +
      'The controller runs the emulator and e2e suites.';
  }
  if (code === 'EADDRINUSE') {
    return `${label} is taken${listenerInfo(port, holder)}\n` +
      'Possible causes include an emulator left over from an aborted run or npm run dev. ' +
      'Nothing was started or stopped.';
  }
  return `${label}: ${code}. Nothing was started or stopped.`;
}

export function leftoverMessage({ port, use }, holder) {
  return `Port ${port} (${use}) is still taken after the run ended${listenerInfo(port, holder)}\n` +
    'Firebase gives an emulator 4 s to stop and then leaves it running. The wrapper stopped nothing.';
}

const root = fileURLToPath(new URL('..', import.meta.url));
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export async function checkInterfaces(probe) {
  // On macOS a loopback bind can succeed alongside a wildcard listener.
  return (await probe('127.0.0.1')) ?? probe();
}

function checkPort(port) {
  return checkInterfaces(host => new Promise(resolve => {
    const server = net.createServer();
    server.once('error', error => resolve(error.code));
    server.listen({ port, host }, () => server.close(() => resolve(null)));
  }));
}

function holderOf(port) {
  const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], {
    encoding: 'utf8',
  });
  return result.status === 0 ? parseLsof(result.stdout) : null;
}

async function waitForPort(entry) {
  const deadline = performance.now() + 10_000;
  while (await checkPort(entry.port) === 'EADDRINUSE') {
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      console.error(leftoverMessage(entry, holderOf(entry.port)));
      return;
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(250, remaining)));
  }
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
}

export function preSpawnCode(signal, markerPresent) {
  return signal || markerPresent ? 128 + os.constants.signals.SIGINT : null;
}

export function writeResult(file, code) {
  if (!file) return;
  try {
    fs.writeFileSync(file, String(code));
  } catch (error) {
    // The outer step may have timed out waiting for this group.
    if (error.code !== 'ENOENT') throw error;
  }
}

async function runInner(mode) {
  let interruptedBy = null;
  // Once started, the runner receives the group's SIGINT directly.
  for (const signal of signals) process.on(signal, () => { interruptedBy ??= signal; });

  const args = decodeArgs(process.env[ARGS_ENV]);
  const { tool, argv } = innerSpawn(mode, args);
  if (tool === 'playwright') argv.unshift('node_modules/@playwright/test/cli.js');
  // Let pending signal callbacks run before the synchronous check and spawn.
  await setImmediate();
  const marker = process.env[INTERRUPTED_ENV];
  let result = preSpawnCode(interruptedBy, marker && fs.existsSync(marker));
  if (result === null) {
    const child = spawn(process.execPath, argv, { cwd: root, stdio: 'inherit' });
    const { code } = await waitForExit(child);
    result = code ?? 1;
  }
  writeResult(process.env[RESULT_ENV], result);
  return result;
}

export function relayInterrupt(pgid) {
  try {
    process.kill(-pgid, 'SIGINT');
  } catch (error) {
    // macOS can report EPERM for a zombie group before Node observes the exit.
    if (error.code === 'ESRCH' || error.code === 'EPERM') return;
    throw error;
  }
}

export function relaySignals(child, marker) {
  let first = null;
  let lastRelay = -Infinity;

  function relay(signal) {
    if (first === null) {
      first = signal;
      // Firebase can start the inner step after this group's first SIGINT.
      try {
        fs.writeFileSync(marker, signal);
      } catch (error) {
        if (error.code !== 'ENOENT') console.error(`Could not record interrupt: ${error.message}`);
      }
    }
    if (child.exitCode !== null || child.signalCode !== null) return;
    // npm may forward the same Ctrl-C that the terminal already delivered.
    const now = performance.now();
    if (now - lastRelay < 500) return;
    lastRelay = now;
    try {
      relayInterrupt(child.pid);
    } catch (error) {
      console.error(`Could not relay the interrupt: ${error.message}`);
    }
  }

  for (const signal of signals) process.on(signal, relay);
  return () => first;
}

export function groupHasProcesses(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

export function shouldRelayAfterExit({ signal, hasProcesses, relayed }) {
  return Boolean(signal) && hasProcesses && !relayed;
}

async function waitForGroup(pgid, firstSignal) {
  const deadline = performance.now() + 10_000;
  let relayed = false;
  for (;;) {
    const hasProcesses = groupHasProcesses(pgid);
    // Firebase can start its script during shutdown, after the first relay.
    if (shouldRelayAfterExit({ signal: firstSignal(), hasProcesses, relayed })) {
      relayInterrupt(pgid);
      relayed = true;
    }
    if (!hasProcesses) return;
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      console.error(`Process group ${pgid} still has processes after the run ended. The wrapper stopped nothing.`);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(250, remaining)));
  }
}

function readResult(file) {
  try {
    return parseResult(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function runOuter(mode, args) {
  const ports = portsFor(mode);
  for (const entry of ports) {
    const code = await checkPort(entry.port);
    if (code) {
      console.error(portMessage(entry, code, holderOf(entry.port)));
      return 1;
    }
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'with-emulators-'));
  const file = path.join(dir, 'result');
  const marker = path.join(dir, 'interrupted');
  let firstSignal, firebase, innerCode;
  try {
    const child = spawn(process.execPath, ['node_modules/firebase-tools/lib/bin/firebase.js', ...firebaseArgv(mode)], {
      cwd: root,
      env: { ...process.env, [ARGS_ENV]: encodeArgs(args), [RESULT_ENV]: file, [INTERRUPTED_ENV]: marker },
      detached: true,
      // Reading the terminal from a background process group can stop it with SIGTTIN.
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    firstSignal = relaySignals(child, marker);
    firebase = await waitForExit(child);
    await waitForGroup(child.pid, firstSignal);
    innerCode = readResult(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  await Promise.all(ports.map(waitForPort));

  const signal = firstSignal();
  const code = finalCode({ signal, firebaseCode: firebase.code, firebaseSignal: firebase.signal, innerCode });
  if (code !== 0 && firebase.code === 0) {
    if (signal) console.error(`Interrupted by ${signal}.`);
    else if (innerCode === null) console.error('The test runner reported no result.');
    else console.error(`The test runner exited with code ${innerCode}.`);
  }
  return code;
}

async function main() {
  let cli;
  try {
    cli = parseCli(process.argv.slice(2));
    if (!cli.inner && cli.mode === 'emu') {
      checkEmuArgs(cli.args, p => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true);
    }
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  return cli.inner ? runInner(cli.mode) : runOuter(cli.mode, cli.args);
}

function entryPath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

if (process.argv[1] && entryPath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
