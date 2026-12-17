import { spawn } from 'node:child_process'
import { gameLaunchArguments } from '../src/engine/gameLaunch.js'
import type {
  GameLaunchLanguage,
  GameLaunchResult,
} from '../src/types/gameDirectory.js'
import { detectGameDirectory, inspectGameDirectory } from './gameDirectoryService.js'

export interface LaunchGameOptions {
  directory?: string
  language: GameLaunchLanguage
  runningExecutablePath?: string
}

function spawnDetached(executablePath: string, args: string[], cwd: string): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let settled = false
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(executablePath, args, {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
    } catch (error) {
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error) })
      return
    }
    child.once('error', (error) => {
      if (settled) return
      settled = true
      resolve({ ok: false, error: error.message })
    })
    child.once('spawn', () => {
      if (settled) return
      settled = true
      child.unref()
      resolve({ ok: true })
    })
  })
}

export async function launchGameClient(options: LaunchGameOptions): Promise<GameLaunchResult> {
  const { language, runningExecutablePath } = options
  const realm = 'global' as const
  if (process.platform !== 'win32') return { realm, status: 'unsupported' }

  const preferredDirectory = options.directory?.trim()
  let detection = preferredDirectory
    ? inspectGameDirectory(realm, preferredDirectory)
    : await detectGameDirectory(realm, runningExecutablePath)
  if (preferredDirectory && detection.status !== 'found') {
    detection = await detectGameDirectory(realm, runningExecutablePath)
  }
  if (detection.status !== 'found' || !detection.directory || !detection.executablePath) {
    return { realm, status: 'not-found' }
  }

  const args = gameLaunchArguments(language)
  const launched = await spawnDetached(detection.executablePath, args, detection.directory)
  if (!launched.ok) {
    return {
      realm,
      status: 'failed',
      directory: detection.directory,
      executablePath: detection.executablePath,
      error: launched.error,
    }
  }
  return {
    realm,
    status: 'started',
    directory: detection.directory,
    executablePath: detection.executablePath,
    ...(args[1] ? { languageArgument: args[1] } : {}),
  }
}
