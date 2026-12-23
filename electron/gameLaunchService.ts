import { spawn } from 'node:child_process'
import koffi from 'koffi'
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

function quoteWindowsArgument(value: string): string {
  if (!/[\s\"]/.test(value)) return value
  return '"' + value.replace(/(\\*)\"/g, '$1$1\\\"').replace(/(\\+)$/g, '$1$1') + '"'
}

function createProcessBreakaway(executablePath: string, args: string[], cwd: string): boolean {
  if (process.platform !== 'win32') return false

  const kernel32 = koffi.load('kernel32.dll')
  const StartupInfo = koffi.struct({
    cb: 'uint32_t',
    lpReserved: 'void *',
    lpDesktop: 'char16_t *',
    lpTitle: 'char16_t *',
    dwX: 'uint32_t',
    dwY: 'uint32_t',
    dwXSize: 'uint32_t',
    dwYSize: 'uint32_t',
    dwXCountChars: 'uint32_t',
    dwYCountChars: 'uint32_t',
    dwFillAttribute: 'uint32_t',
    dwFlags: 'uint32_t',
    wShowWindow: 'uint16_t',
    cbReserved2: 'uint16_t',
    lpReserved2: 'uint8_t *',
    hStdInput: 'void *',
    hStdOutput: 'void *',
    hStdError: 'void *',
  })
  const ProcessInformation = koffi.struct({
    hProcess: 'void *',
    hThread: 'void *',
    dwProcessId: 'uint32_t',
    dwThreadId: 'uint32_t',
  })
  const createProcess = kernel32.func('__stdcall', 'CreateProcessW', 'bool', [
    'const char16_t *', 'char16_t *', 'void *', 'void *', 'bool', 'uint32_t', 'void *', 'const char16_t *',
    koffi.inout(koffi.pointer(StartupInfo)), koffi.out(koffi.pointer(ProcessInformation)),
  ])
  const closeHandle = kernel32.func('__stdcall', 'CloseHandle', 'bool', ['void *'])
  const getLastError = kernel32.func('__stdcall', 'GetLastError', 'uint32_t', [])

  const commandLine = Buffer.from(
    quoteWindowsArgument(executablePath) + (args.length ? ' ' + args.map(quoteWindowsArgument).join(' ') : '') + '\0',
    'utf16le',
  )
  const startupInfo = {
    cb: koffi.sizeof(StartupInfo),
    lpReserved: null,
    lpDesktop: null,
    lpTitle: null,
    dwX: 0,
    dwY: 0,
    dwXSize: 0,
    dwYSize: 0,
    dwXCountChars: 0,
    dwYCountChars: 0,
    dwFillAttribute: 0,
    dwFlags: 0,
    wShowWindow: 0,
    cbReserved2: 0,
    lpReserved2: null,
    hStdInput: null,
    hStdOutput: null,
    hStdError: null,
  }
  const processInformation: Array<{ hProcess?: unknown; hThread?: unknown }> = [{}]
  const CREATE_BREAKAWAY_FROM_JOB = 0x01000000
  const CREATE_NEW_PROCESS_GROUP = 0x00000200
  const DETACHED_PROCESS = 0x00000008
  const started = createProcess(
    Buffer.from(executablePath + '\0', 'utf16le'),
    commandLine,
    null,
    null,
    false,
    CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS,
    null,
    Buffer.from(cwd + '\0', 'utf16le'),
    startupInfo,
    processInformation,
  )
  if (processInformation[0].hThread) closeHandle(processInformation[0].hThread)
  if (processInformation[0].hProcess) closeHandle(processInformation[0].hProcess)
  if (!started) throw new Error('CreateProcessW failed with Win32 error ' + getLastError())
  return true
}

function spawnDetached(executablePath: string, args: string[], cwd: string): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let settled = false
    if (process.platform === 'win32') {
      try {
        createProcessBreakaway(executablePath, args, cwd)
        resolve({ ok: true })
        return
      } catch (error) {
        // Fall through to Node's detached spawn for machines where the parent
        // process is not allowed to break away from its Windows Job object.
        console.warn('[Game] CreateProcessW breakaway launch failed', error)
      }
    }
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
