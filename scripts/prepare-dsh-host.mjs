// Stage the exact pinned Harness Desktop Host without starting an Electron window.
// Calls the upstream MIT-licensed development-project builder; see THIRD_PARTY.md.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmdirSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const client = realpathSync(import.meta.dirname + '/..')
const pin = '9e7a0955611d0ce6ad198b8b750cbb90ee1d120b'
const harnessVersion = '0.3.0-rc.4'
const nodeVersion = '24.24.0'
const pnpmVersion = '11.28.5'
const nodeSha256 = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
const openCodeSha256 = 'fa835dbab886b31ae05fd706e1a603131024d3a7c8abd9ab9ab0330074506080'
const fail = message => { throw new Error(message) }

function stat(path) {
  try { return lstatSync(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
}
function regularDirectory(path) {
  const info = stat(path)
  if (!info?.isDirectory() || info.isSymbolicLink() ||
      realpathSync(path).toLowerCase() !== resolve(path).toLowerCase()) fail('Expected a normal stage directory, not a link.')
  return path
}
function ordinaryFile(path, message, sizeLimit = 16 * 1024 * 1024) {
  const info = stat(path)
  if (!info?.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > sizeLimit) fail(message)
  return path
}
function fileJson(path, message) {
  return JSON.parse(readFileSync(ordinaryFile(path, message), 'utf8'))
}
function verifyPinnedCheckout(source) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' }
  for (const name of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_CONFIG_PARAMETERS','GIT_CONFIG_COUNT'])
    delete env[name]
  const git = args => execFileSync('git', ['-C', source, ...args], {
    env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  }).trim()
  try {
    if (git(['rev-parse', '--verify', 'HEAD']) !== pin) fail('Wrong Harness source checkout.')
    git(['apply', '--reverse', '--check', join(client, 'patches', 'dsh-native-host.patch')])
  } catch {
    fail('Pinned Harness commit or expected Relay Host patch is missing.')
  }
}
async function confirmHash(path, expected, message, limit) {
  const h = createHash('sha256')
  for await (const bytes of createReadStream(ordinaryFile(path, message, limit))) h.update(bytes)
  if (h.digest('hex') !== expected) fail(message)
}
function paths(stage) {
  const source = regularDirectory(join(stage, 'source'))
  const desktop = regularDirectory(join(source, 'apps', 'desktop'))
  const builds = regularDirectory(join(desktop, '.desktop-build'))
  const development = join(builds, 'development')
  const project = join(development, 'project')
  const primary = join(builds, 'targets', 'win-x64', 'runtime', 'primary-runtime')
  return { source, desktop, builds, development, project, primary }
}
function verifyProject(project, source) {
  const d = fileJson(join(project, 'desktop-runtime.json'), 'The prepared Harness Host descriptor is missing.')
  if (d.schemaVersion !== 1 || d.release?.version !== harnessVersion || d.release?.hostProtocolVersion !== 5 ||
      d.platform !== 'win32' || d.arch !== 'x64') fail('The prepared Harness Host descriptor does not match Relay.')
  const entry = join(project, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js')
  const expected = join(source, 'apps', 'desktop-host', 'lib', 'index.js')
  if (realpathSync(entry).toLowerCase() !== realpathSync(expected).toLowerCase()) fail('Unexpected Harness Host link target.')
  const host = readFileSync(ordinaryFile(expected, 'Built Harness Host entry is missing.'), 'utf8')
  if (!host.includes('RELAY_LOCAL_MODEL_PATCH')) fail('Harness Host was built before the Relay patch.')
}
async function prepare(stage) {
  const p = paths(stage)
  verifyPinnedCheckout(p.source)
  if (stat(p.project)) fail('A Harness development project already exists. Use the check command or an empty stage.')
  fileJson(join(p.primary, 'runtime.json'), 'Prepare the Windows primary runtime first.')
  const host = join(p.source, 'apps', 'desktop-host')
  const entry = ordinaryFile(join(host, 'lib', 'index.js'), 'Build the Harness artifacts first.')
  if (!readFileSync(entry, 'utf8').includes('RELAY_LOCAL_MODEL_PATCH')) fail('Build after applying the Relay Host patch.')
  if (!stat(p.development)) mkdirSync(p.development)
  regularDirectory(p.development)
  const tmp = mkdtempSync(join(p.development, 'relay-dsh-prep-'))
  const projectDir = join(tmp, 'project')
  const builder = ordinaryFile(join(p.desktop, 'scripts', 'development-project.ts'), 'Harness development builder is missing.')
  const { prepareDevelopmentProject } = await import(pathToFileURL(builder).href)
  prepareDevelopmentProject({
    projectDir, cliDir: join(p.source, 'apps', 'cli'), hostDir: host,
    dependencyDir: join(p.source, 'node_modules', '.pnpm', 'node_modules'),
    target: 'win-x64',
    release: { schemaVersion: 1, version: harnessVersion, hostProtocolVersion: 5, nodeVersion, pnpmVersion },
  })
  verifyProject(projectDir, p.source)
  if (stat(p.project)) fail('The Harness project appeared during preparation; not replacing it.')
  renameSync(projectDir, p.project)
  rmdirSync(tmp) // known, now-empty directory allocated above
  console.log('Pinned Harness development project prepared. No Desktop process was launched.')
}

async function main() {
  const [verb, stageArg, clientArg, ...extra] = process.argv.slice(2)
  if (process.platform !== 'win32' || process.arch !== 'x64' || process.versions.node !== nodeVersion)
    fail('Use the documented Windows x64 Node 24.24.0 binary.')
  if (verb === '--prepare' && stageArg === undefined) return prepare(regularDirectory(dirname(client)))
  if (verb !== '--check' || extra.length || stageArg && !isAbsolute(stageArg) || clientArg && !isAbsolute(clientArg))
    fail('Usage: prepare-dsh-host.mjs --prepare | --check [absolute stage path] [absolute client path]')
  const stage = regularDirectory(stageArg || dirname(client))
  const app = regularDirectory(clientArg || client)
  if (dirname(app).toLowerCase() !== stage.toLowerCase()) fail('The client must be directly under the stage directory.')
  const p = paths(stage)
  verifyPinnedCheckout(p.source)
  verifyProject(regularDirectory(p.project), p.source)
  fileJson(join(p.primary, 'runtime.json'), 'Windows primary runtime manifest missing.')
  await confirmHash(join(stage, 'tools', 'node-v24.24.0-win-x64', 'node.exe'), nodeSha256, 'Missing or unverified Node binary.', 90 * 1024 * 1024)
  await confirmHash(join(app, 'runtime', 'opencode', 'opencode.exe'), openCodeSha256, 'Missing or unverified OpenCode binary.', 400 * 1024 * 1024)
  console.log('Harness Host, primary runtime manifest, Node and OpenCode pins match the documented stage.')
}
await main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
