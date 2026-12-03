import { app } from 'electron'
import { verify } from 'crypto'
import { copyFile, readFile, stat } from 'fs/promises'
import { extname, join, resolve } from 'path'
import { getMachineCode } from './machineCode'

/**
 * RSA 公钥（2048 bit）——硬编码在客户端，仅用于验证授权签名。
 * 私钥只在签发方手里，永远不接触客户端代码。
 */
const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1RH+2knMvv2+rlJ93Nw+
+QmDiEDKiKzHmva2UwGlgmnRZY4f7h5g8zkhTYyzE2ALDxuPwvZax1+HqGNjWX35
Kkw5jetdZfZlFyAypP6TV/zZXebi1cNZOzg/x6ibqDfEMfjwIhdwCBYAjXwV5NvO
1jQRSsW1i7ATXR+Ry+Isn6DHc7s+uub+RYLu0MTrSf0hsZG5NJ4QtoGWaglvTxlv
hZAIHTAM+iulPsudJXIKGuNVf/TzDrAD/uwa8tZsBy1JngkoTIdSCyBzZMT8qY2f
Ml05OviH1SGTu9P8ro9CS7ibhKOh9JCJnhKLbNukwvAgYTpLlb0d++lEi3uItw5a
8QIDAQAB
-----END PUBLIC KEY-----`

export const EXPECTED_APP_CODE = 'DH.ImageProcessor'
const LICENSE_FILE_NAME = 'license.json'
const LICENSE_FILE_EXTENSIONS = ['.json', '.license', '.lic']

interface LicenseFileV2 {
  /** 签名内容的 base64 编码（即签发端做 RSA-SHA256 的那段原始字节的 base64 表示） */
  Content: string
  /** RSA 签名值的 base64 编码 */
  Signature: string
  /** 明文副本，仅供参考，不参与签名验证 */
  Payload?: Record<string, unknown>
}

interface SignedPayload {
  appCode: string
  machineCode: string
  issuedAt: string
  expireAt: string
  customer: string
  [key: string]: unknown
}

interface VerificationSuccess {
  ok: true
  customer: string
  issuedAt: string
  expireAt: string
}

interface VerificationFailure {
  ok: false
  message: string
}

type VerificationResult = VerificationSuccess | VerificationFailure

/** 把 YYYY-MM-DD 格式解析成本地午夜时间戳，非法格式返回 NaN */
function parseYmd(ymd: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return NaN
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

function todayMidnight(): number {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

interface LicenseFileReadOk {
  ok: true
  data: LicenseFileV2
}

interface LicenseFileReadFail {
  ok: false
  message: string
}

type LicenseFileReadResult = LicenseFileReadOk | LicenseFileReadFail

/** 从磁盘读取并解析 license.json；返回结果包含具体的错误信息 */
async function readLicenseFile(): Promise<LicenseFileReadResult> {
  const path = getLicensePath()
  let raw: string

  // 1) 读文件
  try {
    raw = await readFile(path, 'utf8')
    raw = raw.replace(/^\uFEFF/, '').trim() // 移除 BOM 头（如果存在）
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (err?.code === 'ENOENT') {
      return { ok: false, message: `未找到授权文件：${path}` }
    }
    return { ok: false, message: `读取授权文件失败：${err?.message ?? error}` }
  }

  // 2) JSON 解析
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    const err = error as Error
    return { ok: false, message: `授权文件 JSON 格式错误：${err.message}` }
  }

  // 3) 结构完整性检查（新格式：Content / Signature / Payload）
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, message: '授权文件结构不完整（最外层应为对象）' }
  }
  const lf = data as Partial<LicenseFileV2>
  if (typeof lf.Content !== 'string' || lf.Content.length === 0) {
    return { ok: false, message: '授权文件缺少 Content 字段（签名内容）' }
  }
  if (typeof lf.Signature !== 'string' || lf.Signature.length === 0) {
    return { ok: false, message: '授权文件缺少 Signature 字段（签名值）' }
  }
  // Payload 可选（仅供参考，不参与验证）
  if (lf.Payload !== undefined && (typeof lf.Payload !== 'object' || lf.Payload === null)) {
    return { ok: false, message: '授权文件的 Payload 字段格式错误' }
  }

  return { ok: true, data: data as LicenseFileV2 }
}

/**
 * 验证授权文件：先用 Content 原始字节验签，再从 Content 解码出的 JSON 做字段校验。
 * 全部通过后把授权信息缓存到内存，供主界面展示。
 */
export async function verifyLicense(): Promise<VerificationResult> {
  const read = await readLicenseFile()
  if (!read.ok) {
    return { ok: false, message: read.message }
  }

  const file = read.data

  // ---------- 解码 Content / Signature ----------
  let rawContent: Buffer
  let signatureBuf: Buffer
  try {
    rawContent = Buffer.from(file.Content, 'base64')
  } catch (error) {
    return { ok: false, message: 'Content 字段不是合法的 Base64' }
  }
  try {
    signatureBuf = Buffer.from(file.Signature, 'base64')
  } catch (error) {
    return { ok: false, message: 'Signature 字段不是合法的 Base64' }
  }
  if (rawContent.length === 0) {
    return { ok: false, message: 'Content 解码后为空' }
  }
  if (signatureBuf.length === 0) {
    return { ok: false, message: 'Signature 解码后为空' }
  }

  // ---------- 签名验证（用 Content 原始字节） ----------
  let sigValid = false
  try {
    sigValid = verify('RSA-SHA256', rawContent, PUBLIC_KEY_PEM, signatureBuf)
  } catch (error) {
    console.error('[license] Signature verify threw:', error)
    sigValid = false
  }
  if (!sigValid) {
    return { ok: false, message: '授权文件签名校验失败，文件可能被篡改' }
  }

  // ---------- 从 Content 解码签名内容的 JSON ----------
  let signedPayload: SignedPayload
  try {
    signedPayload = JSON.parse(rawContent.toString('utf8'))
  } catch (error) {
    const err = error as Error
    return { ok: false, message: `Content 解码后不是合法 JSON：${err.message}` }
  }
  if (!signedPayload || typeof signedPayload !== 'object') {
    return { ok: false, message: 'Content 解码后的 JSON 顶层应为对象' }
  }

  // ---------- 基础字段完整性检查 ----------
  if (typeof signedPayload.appCode !== 'string') {
    return { ok: false, message: '授权文件缺少 appCode 字段' }
  }
  if (typeof signedPayload.machineCode !== 'string') {
    return { ok: false, message: '授权文件缺少 machineCode 字段' }
  }
  if (typeof signedPayload.issuedAt !== 'string') {
    return { ok: false, message: '授权文件缺少 issuedAt 字段' }
  }
  if (typeof signedPayload.expireAt !== 'string') {
    return { ok: false, message: '授权文件缺少 expireAt 字段' }
  }
  if (typeof signedPayload.customer !== 'string' || signedPayload.customer.length === 0) {
    return { ok: false, message: '授权文件缺少 customer 字段' }
  }

  // ---------- appCode 匹配 ----------
  if (signedPayload.appCode.toLowerCase() !== EXPECTED_APP_CODE.toLowerCase()) {
    return { ok: false, message: '授权文件不适用于当前程序' }
  }

  // ---------- machineCode 匹配 ----------
  let currentCode = ''
  try {
    currentCode = await getMachineCode()
  } catch (error) {
    console.error('[license] Failed to get machine code:', error)
    return { ok: false, message: '无法读取当前机器识别码' }
  }

  if (signedPayload.machineCode.toLowerCase() !== currentCode.toLowerCase()) {
    return { ok: false, message: '当前机器未获得该授权文件的使用权限' }
  }

  // ---------- 日期校验 ----------
  const issuedTs = parseYmd(signedPayload.issuedAt)
  const expireTs = parseYmd(signedPayload.expireAt)
  const today = todayMidnight()

  if (Number.isNaN(issuedTs)) {
    return { ok: false, message: '授权文件的 issuedAt 日期格式无效' }
  }
  if (Number.isNaN(expireTs)) {
    return { ok: false, message: '授权文件的 expireAt 日期格式无效' }
  }

  if (issuedTs > today) {
    return { ok: false, message: '授权文件尚未生效（issuedAt 晚于当前日期）' }
  }
  if (expireTs < today) {
    return { ok: false, message: `授权文件已过期（到期日期 ${signedPayload.expireAt}）` }
  }

  // ---------- 全部通过，缓存结果 ----------
  licenseCache = {
    ok: true,
    customer: signedPayload.customer,
    issuedAt: signedPayload.issuedAt,
    expireAt: signedPayload.expireAt
  }

  return licenseCache
}

/** 验证通过后的授权信息缓存；未验证或验证失败时为 null */
let licenseCache: VerificationSuccess | null = null

/** 取缓存的授权信息（供主界面展示）；尚未验证时返回 null */
export function getCurrentLicense(): VerificationSuccess | null {
  return licenseCache
}

/** 清空授权缓存（在重新验证前调用） */
export function resetLicenseCache(): void {
  licenseCache = null
}

/** 返回授权文件路径（userData 下） */
export function getLicensePath(): string {
  return join(app.getPath('userData'), LICENSE_FILE_NAME)
}

/**
 * 把用户选中的 license 文件复制到 userData 下并重新验证。
 * 会做后缀校验、大小限制、路径安全检查，再调用 verifyLicense() 验签和字段。
 * 安全策略：先对源文件内容做验证，通过后再覆盖正式路径——避免验证失败时破坏原 license。
 */
export async function installLicenseFile(sourcePath: string): Promise<VerificationResult> {
  resetLicenseCache()

  // 1) 路径安全：resolve 后再取后缀
  const resolved = resolve(sourcePath)
  if (!LICENSE_FILE_EXTENSIONS.includes(extname(resolved).toLowerCase())) {
    return { ok: false, message: `授权文件必须是 ${LICENSE_FILE_EXTENSIONS.join('、')} 格式` }
  }

  // 2) 大小限制：license.json 正常只有几 KB，超过 100KB 肯定是错的
  try {
    const fileStat = await stat(resolved)
    if (fileStat.size > 100 * 1024) {
      return { ok: false, message: '授权文件过大（超过 100KB）' }
    }
    if (fileStat.size === 0) {
      return { ok: false, message: '授权文件为空' }
    }
  } catch {
    return { ok: false, message: '无法读取授权文件' }
  }

  // 3) 先直接对源文件做验证（不污染正式路径）
  const dryRun = await verifyLicenseAtPath(resolved)
  if (!dryRun.ok) {
    return dryRun
  }

  // 4) 验证通过 → 复制到正式路径
  const target = getLicensePath()
  try {
    await copyFile(resolved, target)
  } catch (error) {
    console.error('[license] copyFile failed:', error)
    return { ok: false, message: '写入授权文件失败' }
  }

  // 5) 重新验证正式文件（双保险 + 刷新 licenseCache）
  return verifyLicense()
}

/** 在指定路径做完整授权验证（读文件 → 验签 → 字段校验），不缓存结果 */
async function verifyLicenseAtPath(path: string): Promise<{ ok: true } | { ok: false; message: string }> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    return { ok: false, message: `无法读取授权文件：${(error as Error).message}` }
  }

  let data: unknown
  try {
    raw = raw.replace(/^\uFEFF/, '').trim() // 移除 BOM 头（如果存在）
    data = JSON.parse(raw)
  } catch (error) {
    return { ok: false, message: `授权文件 JSON 格式错误：${(error as Error).message}` }
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, message: '授权文件结构不完整（最外层应为对象）' }
  }
  const lf = data as Partial<LicenseFileV2>
  if (typeof lf.Content !== 'string' || lf.Content.length === 0) {
    return { ok: false, message: '授权文件缺少 Content 字段（签名内容）' }
  }
  if (typeof lf.Signature !== 'string' || lf.Signature.length === 0) {
    return { ok: false, message: '授权文件缺少 Signature 字段（签名值）' }
  }

  // 解码 Content / Signature
  let rawContent: Buffer
  let signatureBuf: Buffer
  try {
    rawContent = Buffer.from(lf.Content, 'base64')
  } catch {
    return { ok: false, message: 'Content 字段不是合法的 Base64' }
  }
  try {
    signatureBuf = Buffer.from(lf.Signature, 'base64')
  } catch {
    return { ok: false, message: 'Signature 字段不是合法的 Base64' }
  }
  if (rawContent.length === 0) return { ok: false, message: 'Content 解码后为空' }
  if (signatureBuf.length === 0) return { ok: false, message: 'Signature 解码后为空' }

  // 验签
  let sigValid = false
  try {
    sigValid = verify('RSA-SHA256', rawContent, PUBLIC_KEY_PEM, signatureBuf)
  } catch {
    sigValid = false
  }
  if (!sigValid) return { ok: false, message: '授权文件签名校验失败，文件可能被篡改' }

  // 解析签名内容
  let signedPayload: SignedPayload
  try {
    signedPayload = JSON.parse(rawContent.toString('utf8'))
  } catch (error) {
    return { ok: false, message: `Content 解码后不是合法 JSON：${(error as Error).message}` }
  }

  // 字段校验
  if (typeof signedPayload.appCode !== 'string') return { ok: false, message: '授权文件缺少 appCode 字段' }
  if (typeof signedPayload.machineCode !== 'string') return { ok: false, message: '授权文件缺少 machineCode 字段' }
  if (typeof signedPayload.issuedAt !== 'string') return { ok: false, message: '授权文件缺少 issuedAt 字段' }
  if (typeof signedPayload.expireAt !== 'string') return { ok: false, message: '授权文件缺少 expireAt 字段' }
  if (typeof signedPayload.customer !== 'string' || signedPayload.customer.length === 0) {
    return { ok: false, message: '授权文件缺少 customer 字段' }
  }

  if (signedPayload.appCode.toLowerCase() !== EXPECTED_APP_CODE.toLowerCase()) {
    return { ok: false, message: '授权文件不适用于当前程序' }
  }

  let currentCode = ''
  try {
    currentCode = await getMachineCode()
  } catch {
    return { ok: false, message: '无法读取当前机器识别码' }
  }
  if (signedPayload.machineCode.toLowerCase() !== currentCode.toLowerCase()) {
    return { ok: false, message: '当前机器未获得该授权文件的使用权限' }
  }

  const issuedTs = parseYmd(signedPayload.issuedAt)
  const expireTs = parseYmd(signedPayload.expireAt)
  const today = todayMidnight()
  if (Number.isNaN(issuedTs)) return { ok: false, message: '授权文件的 issuedAt 日期格式无效' }
  if (Number.isNaN(expireTs)) return { ok: false, message: '授权文件的 expireAt 日期格式无效' }
  if (issuedTs > today) return { ok: false, message: '授权文件尚未生效（issuedAt 晚于当前日期）' }
  if (expireTs < today) return { ok: false, message: `授权文件已过期（到期日期 ${signedPayload.expireAt}）` }

  return { ok: true }
}
