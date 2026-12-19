/** Relay owns data directories independent of upstream Desktop and CLI. */
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

/**
 * Prepare the independent profile before Electron acquires its instance lock.
 * @param appData - OS application data directory.
 * @param profileRoot - Optional explicit absolute root for portable or test runs.
 * @returns Resolved data directories, each a real child of Relay's root.
 */
export function relayDesktopState(appData: string, profileRoot?: string): {
  home: string; agents: string; userData: string
} {
  if (profileRoot !== undefined && !isAbsolute(profileRoot)) {
    throw new Error('RELAY_DESKTOP_STATE_DIR must be an absolute path.')
  }
  const root = resolve(profileRoot ?? join(appData, 'Relay Desktop'))
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const canonical = realpathSync(root)
  if (lstatSync(root).isSymbolicLink()) throw new Error('Relay Desktop data directory cannot be a symbolic link.')
  const own = (name: string): string => {
    const directory = join(canonical, name)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const actual = realpathSync(directory)
    if (lstatSync(directory).isSymbolicLink() || relative(canonical, actual) !== name) {
      throw new Error('Relay Desktop profile cannot point to another directory.')
    }
    return actual
  }
  return { home: own('harness'), agents: own('agents'), userData: own('browser') }
}
