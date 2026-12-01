import { execFile } from 'child_process'
import { createHash } from 'crypto'
import { readFile } from 'fs/promises'

// 部分主板厂商会返回占位符，这类值不能作为指纹来源
const INVALID_SERIAL_VALUES = new Set([
  '',
  'none',
  'unknown',
  'n/a',
  'not specified',
  'default string',
  'to be filled by o.e.m.',
  'system serial number',
  'not available',
  'invalid'
])

function normalizeSerial(raw: string): string {
  const value = raw.trim()
  return INVALID_SERIAL_VALUES.has(value.toLowerCase()) ? '' : value
}

function runCommand(file: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 10000 }, (error, stdout) => {
      if (error) {
        reject(error)
        return
      }
      resolvePromise(stdout)
    })
  })
}

async function readSerialFile(file: string): Promise<string> {
  try {
    return normalizeSerial(await readFile(file, 'utf8'))
  } catch {
    return ''
  }
}

// Windows：通过 PowerShell 的 CIM 接口读取主板序列号
async function readWindowsSerial(): Promise<string> {
  const stdout = await runCommand('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    '(Get-CimInstance -ClassName Win32_BaseBoard).SerialNumber'
  ])
  return normalizeSerial(stdout)
}

// Linux：优先读取 DMI 中的主板序列号，普通用户无权限时退回系统机器标识
async function readLinuxSerial(): Promise<string> {
  const dmiFiles = ['/sys/class/dmi/id/board_serial', '/sys/class/dmi/id/product_serial']

  for (const file of dmiFiles) {
    const serial = await readSerialFile(file)
    if (serial) return serial
  }

  const machineId =
    (await readSerialFile('/etc/machine-id')) || (await readSerialFile('/var/lib/dbus/machine-id'))

  if (machineId) return machineId

  throw new Error('Unable to read a stable machine identifier')
}

// macOS：IOPlatformSerialNumber 为整机硬件序列号
async function readDarwinSerial(): Promise<string> {
  const stdout = await runCommand('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
  const match = /"IOPlatformSerialNumber"\s*=\s*"([^"]+)"/.exec(stdout)
  return normalizeSerial(match?.[1] ?? '')
}

async function readMachineSerial(): Promise<string> {
  if (process.platform === 'win32') return readWindowsSerial()
  if (process.platform === 'darwin') return readDarwinSerial()
  return readLinuxSerial()
}

let machineCodeCache = ''

/** 返回当前机器的唯一识别码（主板序列号的 MD5 摘要） */
export async function getMachineCode(): Promise<string> {
  if (machineCodeCache) return machineCodeCache

  const serial = await readMachineSerial()
  if (!serial) throw new Error('Empty machine serial number')

  machineCodeCache = createHash('md5').update(serial).digest('hex')
  return machineCodeCache
}
