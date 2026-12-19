import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = dirname(fileURLToPath(import.meta.url))
const repo = 'https://github.com/deepseek-ai/deepseek-harness.git'
const commit = '9e7a0955611d0ce6ad198b8b750cbb90ee1d120b'
const checkout = join(source, 'dsh-source')
const state = join(source, '.relay-state')
const verb = process.argv[2] ?? 'help'
const win = process.platform === 'win32'

function run(program, args, cwd = source) {
  // Only pinned program names and fixed arguments use CMD for Windows pnpm.
  const pnpmViaCmd = win && program === 'pnpm'
  const executable = pnpmViaCmd ? 'cmd.exe' : program
  const vector = pnpmViaCmd ? ['/d', '/c', program, ...args] : args
  const runner = spawnSync(executable, vector, { stdio: 'inherit', cwd, shell: false,
    env: { ...process.env, RELAY_DESKTOP_STATE_DIR: state, DSH_TELEMETRY_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0', DSH_DESKTOP_OPEN_DEVTOOLS: '0' } })
  if (runner.error) throw runner.error
  if (runner.status !== 0) throw new Error(`${program} ${args.join(' ')} failed (${runner.status ?? runner.signal})`)
}
function gitText(args) {
  const child = spawnSync('git', args, { encoding: 'utf8', cwd: checkout, shell: false, windowsHide: true })
  if (child.error) throw child.error
  if (child.status !== 0) throw new Error(`git ${args.join(' ')} failed`)
  return child.stdout.trim()
}
function nodeVersion() {
  const [major, minor, patch] = process.versions.node.split('.').map(Number)
  if (!(major === 24 && (minor > 22 || minor === 22 && patch >= 3)
    || major > 26 || major === 26 && (minor > 13 || minor === 13 && patch >= 1))) {
    throw new Error('Install Node.js 24.22.3+ (24.x) or 26.13.1+.')
  }
}
function prepare() {
  nodeVersion()
  if (existsSync(checkout)) throw new Error('dsh-source already exists. This script will not overwrite a checkout. Use a fresh extracted folder, or run install/build in the existing Relay checkout.')
  run('git', ['-c', 'core.hooksPath=/dev/null', 'init', checkout])
  run('git', ['config', '--local', 'core.autocrlf', 'false'], checkout)
  if (win) run('git', ['config', '--local', 'core.longpaths', 'true'], checkout)
  run('git', ['-c', 'core.hooksPath=/dev/null', 'fetch', '--depth=1', repo, commit], checkout)
  run('git', ['-c', 'core.hooksPath=/dev/null', 'checkout', '--detach', 'FETCH_HEAD'], checkout)
  if (gitText(['rev-parse', 'HEAD']) !== commit) throw new Error('Upstream commit mismatch.')
  run('git', ['apply', '--check', '--whitespace=error', join(source, 'dsh-relay.patch')], checkout)
  run('git', ['apply', '--whitespace=error', join(source, 'dsh-relay.patch')], checkout)
  cpSync(join(source, 'relay-overlay'), checkout, { recursive: true, force: true })
}
function requireSource() {
  nodeVersion()
  if (!existsSync(checkout) || lstatSync(checkout).isSymbolicLink() || gitText(['rev-parse', 'HEAD']) !== commit
    || !readFileSync(join(checkout, 'apps', 'desktop', 'src', 'main.ts'), 'utf8').includes('RelayLocalRuntime')) {
    throw new Error('Run node bootstrap.mjs prepare in a fresh extracted Relay source folder.')
  }
}
async function main() {
  if (verb === 'prepare') { prepare(); return }
  if (verb === 'install') {
    requireSource()
    run('pnpm', ['--version'], checkout)
    run('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], checkout)
    run('pnpm', ['--filter', '@deepseek-ai/dsh-desktop', 'exec', 'install-electron'], checkout)
    return
  }
  if (verb === 'package-windows') {
    requireSource()
    if (!win || process.arch !== 'x64') throw new Error('The Win x64 portable build needs Windows x64 and its native toolchain.')
    if (!existsSync(join(checkout, 'node_modules'))) throw new Error('Run node bootstrap.mjs install first.')
    // Explicit, local, unsigned portable directory; no updater feed or remote publishing credentials.
    run('pnpm', ['--filter', '@deepseek-ai/dsh-desktop', 'run', 'package:win:x64:unsigned', '--dir'], checkout)
    return
  }
  if (verb === 'build' || verb === 'run') {
    requireSource()
    if (!existsSync(join(checkout, 'node_modules'))) throw new Error('Run node bootstrap.mjs install first.')
    if (verb === 'build') {
      run('pnpm', ['run', 'build:artifacts', '--serial'], checkout)
      run('pnpm', ['run', 'build:desktop'], checkout)
    } else run('pnpm', ['run', 'start:desktop'], checkout)
    return
  }
  if (verb !== 'help') throw new Error('Unknown command.')
  console.log('Relay Desktop source preview\n  node bootstrap.mjs prepare\n  node bootstrap.mjs install\n  node bootstrap.mjs build\n  node bootstrap.mjs run\n  node bootstrap.mjs package-windows\nSee README.md for requirements and installed sidecars.')
}
await main().catch(error => { console.error(error.message); process.exitCode = 1 })
