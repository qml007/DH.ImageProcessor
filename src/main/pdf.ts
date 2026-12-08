import { app, nativeImage } from 'electron'
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import {
  PDFDocument,
  PDFFont,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFPage,
  type PDFImage as PdfLibImage
} from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'

interface PdfImageData {
  width: number
  height: number
  data: Buffer
}

interface JpegInfo {
  width: number
  height: number
  components: number
  baseline: boolean
  /** 每英寸像素数，未声明时为 0 */
  dpi: number
}

interface PngInfo {
  width: number
  height: number
  bitDepth: number
  colorType: number
  interlace: number
  idat: Buffer
  /** 每英寸像素数，未声明时为 0 */
  dpi: number
}

/** 未嵌入 DPI 元数据时的假定扫描分辨率 */
const DEFAULT_IMAGE_DPI = 200

/** OCR 文字块，坐标为图像像素（左上角原点） */
export interface PdfTextBlock {
  text: string
  x: number
  y: number
  width: number
  height: number
}

const DATA_URL_PATTERN = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s

const JPEG_QUALITY = 80

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
])

let fontBytesPromise: Promise<Buffer> | null = null

const fontPath = (): string => {
  const candidates = [
    join(process.resourcesPath, 'fonts', 'NotoSansSC-Regular.otf'),
    join(process.cwd(), 'resources', 'fonts', 'NotoSansSC-Regular.otf'),
    join(app.getAppPath(), 'resources', 'fonts', 'NotoSansSC-Regular.otf')
  ]

  return candidates.find((item) => existsSync(item)) ?? candidates[0]
}

const loadFontBytes = (): Promise<Buffer> => {
  if (!fontBytesPromise) {
    fontBytesPromise = readFile(fontPath()).catch((error) => {
      fontBytesPromise = null
      throw error
    })
  }
  return fontBytesPromise
}

function decodeDataUrl(dataUrl: string): { mime: string; data: Buffer } | null {
  const match = DATA_URL_PATTERN.exec(dataUrl.trim())
  if (!match) return null

  return { mime: match[1].toLowerCase(), data: Buffer.from(match[2], 'base64') }
}

function sniffImageFormat(buffer: Buffer): 'jpeg' | 'png' | 'other' {
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpeg'
  if (buffer.length >= 8 && buffer.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png'
  return 'other'
}

function parseJpeg(buffer: Buffer): JpegInfo | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null

  let offset = 2
  let dpi = 0

  while (offset + 3 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1
      continue
    }

    let marker = buffer[offset + 1]

    while (marker === 0xff && offset + 2 < buffer.length) {
      offset += 1
      marker = buffer[offset + 1]
    }

    offset += 2

    if (marker === 0x00 || marker === 0xd8 || marker === 0xd9) continue
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > buffer.length) break

    const segmentLength = buffer.readUInt16BE(offset)

    // APP0 JFIF：marker = 0xE0，段内容以 "JFIF\0" 开头
    if (marker === 0xe0 && offset + 14 < buffer.length) {
      const id = buffer.toString('ascii', offset + 2, offset + 7)
      if (id === 'JFIF\0') {
        const densityUnits = buffer.readUInt8(offset + 9)
        const xDensity = buffer.readUInt16BE(offset + 10)
        // densityUnits: 0=无单位, 1=每英寸, 2=每厘米
        if (densityUnits === 1 && xDensity > 0) {
          dpi = xDensity
        } else if (densityUnits === 2 && xDensity > 0) {
          dpi = Math.round(xDensity * 2.54)
        }
      }
    }

    if (SOF_MARKERS.has(marker) && offset + 7 < buffer.length) {
      const height = buffer.readUInt16BE(offset + 3)
      const width = buffer.readUInt16BE(offset + 5)
      const components = buffer.readUInt8(offset + 7)

      if (!width || !height || !components) return null

      return { width, height, components, baseline: marker === 0xc0 || marker === 0xc1, dpi }
    }

    if (segmentLength < 2) break
    offset += segmentLength
  }

  return null
}

function parsePng(buffer: Buffer): PngInfo | null {
  if (buffer.length < 8) return null
  if (buffer.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null

  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  let interlace = -1
  let dpi = 0
  const idats: Buffer[] = []

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length

    if (dataEnd > buffer.length) break

    if (type === 'IHDR') {
      width = buffer.readUInt32BE(dataStart)
      height = buffer.readUInt32BE(dataStart + 4)
      bitDepth = buffer.readUInt8(dataStart + 8)
      colorType = buffer.readUInt8(dataStart + 9)
      interlace = buffer.readUInt8(dataStart + 12)
    } else if (type === 'pHYs' && length >= 9) {
      const ppux = buffer.readUInt32BE(dataStart)
      const unit = buffer.readUInt8(dataStart + 8)
      // unit: 0=未知, 1=米
      if (unit === 1 && ppux > 0) {
        dpi = Math.round(ppux * 0.0254)
      }
    } else if (type === 'IDAT') {
      idats.push(buffer.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }

    offset = dataEnd + 4
  }

  if (!width || !height || !idats.length) return null

  return { width, height, bitDepth, colorType, interlace, idat: Buffer.concat(idats), dpi }
}

function transcodeToJpeg(buffer: Buffer): PdfImageData | null {
  const image = nativeImage.createFromBuffer(buffer)
  if (image.isEmpty()) return null

  const { width, height } = image.getSize()
  const jpeg = image.toJPEG(JPEG_QUALITY)
  if (!width || !height || !jpeg.length) return null

  return { width, height, data: Buffer.from(jpeg) }
}

interface EmbeddedPageImage {
  image: PdfLibImage
  /** 原始像素宽 */
  pixelWidth: number
  /** 原始像素高 */
  pixelHeight: number
  /** 图像 DPI，未声明时为 0 */
  dpi: number
}

async function embedImage(doc: PDFDocument, dataUrl: string): Promise<EmbeddedPageImage | null> {
  const decoded = decodeDataUrl(dataUrl)
  if (!decoded) return null

  const format = sniffImageFormat(decoded.data)

  if (format === 'jpeg') {
    const info = parseJpeg(decoded.data)
    if (info) {
      try {
        const image = await doc.embedJpg(decoded.data)
        return { image, pixelWidth: info.width, pixelHeight: info.height, dpi: info.dpi }
      } catch {
        // CMYK 等特殊 JPEG 交给 nativeImage 重新编码
      }
    }
  }

  if (format === 'png') {
    const info = parsePng(decoded.data)
    if (info) {
      try {
        const image = await doc.embedPng(decoded.data)
        return { image, pixelWidth: info.width, pixelHeight: info.height, dpi: info.dpi }
      } catch {
        // 特殊 PNG 交给 nativeImage 重新编码
      }
    }
  }

  const jpeg = transcodeToJpeg(decoded.data)
  if (!jpeg) return null

  const image = await doc.embedJpg(jpeg.data)
  return { image, pixelWidth: jpeg.width, pixelHeight: jpeg.height, dpi: 0 }
}

/** 在图片上叠加不可见文字层（渲染模式 3），使 PDF 可搜索、可复制 */
function drawTextLayer(
  page: PDFPage,
  font: PDFFont,
  blocks: PdfTextBlock[],
  _pageWidth: number,
  pageHeight: number,
  scale: number
): void {
  page.pushOperators(
    PDFOperator.of(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(3)])
  )

  for (const block of blocks) {
    const text = block.text.replace(/\s+/g, ' ').trim()
    if (!text || block.width <= 0 || block.height <= 0) continue

    const blockW = block.width * scale
    const blockH = block.height * scale

    let size = Math.max(blockH * 0.9, 4)

    try {
      const naturalWidth = font.widthOfTextAtSize(text, size)
      if (naturalWidth > blockW) {
        size *= blockW / naturalWidth
      }

      const x = block.x * scale
      const y = pageHeight - block.y * scale - blockH + (blockH - size) / 2
      page.drawText(text, { x, y, size, font })
    } catch {
      // 个别字符无法编码时跳过该行，不影响图片页
    }
  }

  page.pushOperators(
    PDFOperator.of(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(0)])
  )
}

export interface PdfBuildResult {
  pdf: Buffer | null
  used: number
  skipped: number
  skippedIndexes: number[]
}

export async function buildPdfFromDataUrls(
  dataUrls: string[],
  textPages: Array<PdfTextBlock[] | undefined> = []
): Promise<PdfBuildResult> {
  const skippedIndexes: number[] = []
  const doc = await PDFDocument.create()

  // 只有确有可绘制的文字块时才嵌入字体：无文字时仍然子集化字体，
  // 会让 @pdf-lib/fontkit 的 CFFSubset 在保存阶段抛出未捕获的 RangeError
  const hasDrawableText = textPages.some((blocks) =>
    blocks?.some(
      (block) => !!block.text.replace(/\s+/g, ' ').trim() && block.width > 0 && block.height > 0
    )
  )

  let font: PDFFont | null = null
  if (hasDrawableText) {
    try {
      doc.registerFontkit(fontkit)
      font = await doc.embedFont(await loadFontBytes(), { subset: true })
    } catch (error) {
      console.error('Failed to embed OCR font, exporting image-only PDF:', error)
    }
  }

  let used = 0

  for (let index = 0; index < dataUrls.length; index += 1) {
    const embedded = await embedImage(doc, dataUrls[index])
    if (!embedded) {
      skippedIndexes.push(index)
      continue
    }

    // 像素 → PDF 点：1 pt = 1/72 英寸，所以 scale = 72 / DPI
    const dpi = embedded.dpi || DEFAULT_IMAGE_DPI
    const scale = 72 / dpi
    const pageWidth = embedded.pixelWidth * scale
    const pageHeight = embedded.pixelHeight * scale

    const page = doc.addPage([pageWidth, pageHeight])
    page.drawImage(embedded.image, { x: 0, y: 0, width: pageWidth, height: pageHeight })

    const blocks = textPages[index]
    if (font && blocks?.length) {
      drawTextLayer(page, font, blocks, pageWidth, pageHeight, scale)
    }

    used += 1
  }

  if (!used) {
    return { pdf: null, used: 0, skipped: skippedIndexes.length, skippedIndexes }
  }

  const bytes = await doc.save()

  return {
    pdf: Buffer.from(bytes),
    used,
    skipped: skippedIndexes.length,
    skippedIndexes
  }
}
