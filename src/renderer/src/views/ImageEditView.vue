<script setup lang="ts">
import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  shallowRef,
  watch
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import hotkeys from 'hotkeys-js'
import { imageStore, type EditableImage } from '../stores/imageStore'
import { hotkeyStore } from '../stores/hotkeyStore'
import { IMG_PROC_CATEGORY, acceleratorToHotkeysJs, formatAccelerator } from '../utils/hotkeys'
import { formatSize } from '../utils/format'
import { markTabReplace } from '../utils/tabs'
import {
  rotateImage,
  flipImage,
  grayscaleImage,
  vintageImage,
  sharpenImage,
  deskewImage,
  deskewImageByLineAngle,
  createPixelSampler,
  createOcrOrientationScorer,
  samplePixel,
  removeSimilarColor,
  maskRegion,
  centerRegion,
  cropRegionDataUrl,
  type PixelSampler,
  type FlipDirection,
  type RotationAngle
} from '../utils/image'
import type { SystemFontFamilyInfo } from '../../../preload/index.d'

const COLOR_TOLERANCE = 60
const MIN_SELECTION_PX = 4
const MIN_LINE_PX = 10

interface EditAction {
  key: string
  label: string
  desc: string
  variant: 'default' | 'danger'
  icon: string[]
}

const route = useRoute()
const router = useRouter()

const image = computed(() => imageStore.find(String(route.params.id)))

const images = computed(() => imageStore.images)

const currentIndex = computed(() =>
  image.value ? images.value.findIndex((item) => item.id === image.value?.id) : -1
)

const prevImage = computed(() =>
  currentIndex.value > 0 ? images.value[currentIndex.value - 1] : undefined
)

const nextImage = computed(() =>
  currentIndex.value >= 0 && currentIndex.value < images.value.length - 1
    ? images.value[currentIndex.value + 1]
    : undefined
)

const positionText = computed(() =>
  currentIndex.value >= 0 ? `第 ${currentIndex.value + 1} 张 / 共 ${images.value.length} 张` : ''
)

// 当前批次底色：旋转、去色、保留居中、区域处理等需要填充背景的操作使用
const batchBgColor = ref('#FFFFFF')

// 当前批次编号
const batCode = ref('')

const loadBatchInfo = async (): Promise<void> => {
  const batId = imageStore.batId
  if (!batId) return

  try {
    const result = await window.api.getBatInfo({ batId })
    if (result.ok && result.item?.bgColor) {
      batchBgColor.value = result.item.bgColor
      batCode.value = result.item.batCode
    }
  } catch (error) {
    console.error('Failed to load batch bg color:', error)
  }
}

const actions: EditAction[] = [
  {
    key: 'rotate-left',
    label: '左旋 90 度',
    desc: '逆时针旋转图片 90°',
    variant: 'default',
    icon: ['M3 5v5h5', 'M3.5 10a8 8 0 1 0 2-5.3']
  },
  {
    key: 'rotate-right',
    label: '右旋 90 度',
    desc: '顺时针旋转图片 90°',
    variant: 'default',
    icon: ['M21 5v5h-5', 'M20.5 10a8 8 0 1 1-2-5.3']
  },
  {
    key: 'flip-horizontal',
    label: '水平翻转',
    desc: '左右对换图片（水平镜像）',
    variant: 'default',
    icon: ['M12 3v18', 'M9 7 4 12l5 5z', 'M15 7l5 5-5 5z']
  },
  {
    key: 'flip-vertical',
    label: '垂直翻转',
    desc: '上下对换图片（垂直镜像）',
    variant: 'default',
    icon: ['M3 12h18', 'M7 9l5-5 5 5z', 'M7 15l5 5 5-5z']
  },
  {
    key: 'auto-correct',
    label: '自动校正倾斜角',
    desc: '自动检测并摆正图片倾斜',
    variant: 'default',
    icon: ['M4 20 20 4', 'M4 4h6', 'M20 20h-6']
  },
  {
    key: 'manual-correct',
    label: '手动校正倾斜角',
    desc: '在图片上拖出一条直线，按该线倾斜角摆正图片',
    variant: 'default',
    icon: ['M4 20 20 4', 'M4 20h5', 'M4 20v-5']
  },
  {
    key: 'remove-color',
    label: '去色',
    desc: '吸取颜色，将相近像素置为底色',
    variant: 'default',
    icon: ['M12 3.5c3.6 4 6.2 7.2 6.2 10.5a6.2 6.2 0 1 1-12.4 0c0-3.3 2.6-6.5 6.2-10.5z']
  },
  {
    key: 'clean-border',
    label: '去黑边',
    desc: '去除图像四周的黑边，并以底色填充',
    variant: 'default',
    icon: ['M3 3h18v18H3z', 'M7 7h10v10H7z']
  },
  {
    key: 'discard',
    label: '去除',
    desc: '将所选区域清空为底色',
    variant: 'danger',
    icon: ['M4 7h16', 'M9 7V5h6v2', 'M6 7l1 13h10l1-13', 'M10 11v5', 'M14 11v5']
  },
  {
    key: 'keep',
    label: '保留',
    desc: '仅保留所选区域，其余清空为底色',
    variant: 'default',
    icon: ['M20 6 9 17l-5-5']
  },
  {
    key: 'keep-center',
    label: '保留并居中',
    desc: '仅保留所选区域，并移到图片正中央',
    variant: 'default',
    icon: [
      'M12 3v3.5',
      'M12 17.5v3.5',
      'M3 12h3.5',
      'M17.5 12h3.5',
      'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'
    ]
  },
  {
    key: 'grayscale',
    label: '灰度',
    desc: '将图片转换为黑白灰度效果',
    variant: 'default',
    icon: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 3v18', 'M12 7a5 5 0 0 1 0 10z']
  },
  {
    key: 'vintage',
    label: '复古',
    desc: '为图片添加复古胶片色调',
    variant: 'default',
    icon: [
      'M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z',
      'M12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z'
    ]
  },
  {
    key: 'sharpen',
    label: '锐化',
    desc: '加黑并锐化图片中的文字',
    variant: 'default',
    icon: ['M12 2 3 20h18z', 'M12 8v5', 'M12 16v.01']
  },
  {
    key: 'page-number',
    label: '插入页码',
    desc: '在图片任意位置添加自定义页码',
    variant: 'default',
    icon: ['M6 3h12v18H6z', 'M12 8v8', 'M9.5 10 12 8']
  }
]

const messageVisible = ref(false)
const messageTitle = ref('')
const messageText = ref('')

const notice = ref('')
const processing = ref(false)

const picking = ref(false)
const sampler = shallowRef<PixelSampler | null>(null)
const hoverColor = ref<{ r: number; g: number; b: number } | null>(null)
const pickerPos = ref({ x: 0, y: 0 })
const stageRef = ref<HTMLElement | null>(null)
const frameRef = ref<HTMLElement | null>(null)
const imgRef = ref<HTMLImageElement | null>(null)

const selection = ref<{ x: number; y: number; w: number; h: number } | null>(null)
const dragging = ref(false)
let dragOrigin: { x: number; y: number } | null = null
let dragStartClient: { x: number; y: number } | null = null

const manualMode = ref(false)
const lineDrawing = ref(false)
const linePoints = ref<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
let lineOrigin: { x: number; y: number } | null = null

// ---------- 当前档案图像多选 ----------
const initialImageId = route.params.id ? String(route.params.id) : ''
const selectedImageIds = ref<string[]>(initialImageId ? [initialImageId] : [])
const selectionAnchorId = ref<string | null>(initialImageId || null)

/** 始终按档案列表顺序返回选中图像，并排除其他档案的残留选择 */
const selectedImages = computed(() => {
  const arcId = image.value?.arcId
  if (!arcId) return []
  const selected = new Set(selectedImageIds.value)
  return imageStore.imagesOf(arcId).filter((item) => selected.has(item.id))
})

const hasMultiImageSelection = computed(() => selectedImages.value.length > 1)
const isTreeImageSelected = (id: string): boolean => selectedImageIds.value.includes(id)

// ---------- 插入页码 ----------
interface PageNumberSettings {
  text: string
  family: string
  bold: boolean
  italic: boolean
  sizePx: number
  color: string
  direction: 'horizontal' | 'vertical'
}

type PageNumberRange = 'current' | 'selected' | 'to-last'

const PAGE_NUMBER_MIN_SIZE = 6
const PAGE_NUMBER_MAX_SIZE = 400
const PAGE_NUMBER_DEFAULT_SIZE = 48
const PAGE_NUMBER_DEFAULT_COLOR = '#000000'
// 默认落在图片右下角（按文本中心点定位）
const PAGE_NUMBER_DEFAULT_ANCHOR = { x: 0.88, y: 0.92 }

const pageNumberMode = ref(false)
const pageNumberMoving = ref(false)
const pageNumberAnchor = ref<{ x: number; y: number } | null>(null)
const pageNumberCardOpen = ref(false)
const pageNumberRange = ref<PageNumberRange>('current')
const pageNumberSettings = reactive<PageNumberSettings>({
  text: '',
  family: '',
  bold: false,
  italic: false,
  sizePx: PAGE_NUMBER_DEFAULT_SIZE,
  color: PAGE_NUMBER_DEFAULT_COLOR,
  direction: 'horizontal'
})

const systemFonts = ref<SystemFontFamilyInfo[]>([])
const fontsLoading = ref(false)
const fontsLoaded = ref(false)
const fontKeyword = ref('')
const fontListOpen = ref(false)
let fontsRequest: Promise<void> | null = null

const currentFont = computed(() =>
  systemFonts.value.find((item) => item.id === pageNumberSettings.family)
)

const filteredFonts = computed(() => {
  const keyword = fontKeyword.value.trim().toLowerCase()
  if (!keyword) return systemFonts.value

  return systemFonts.value.filter(
    (item) =>
      item.displayName.toLowerCase().includes(keyword) ||
      item.family.toLowerCase().includes(keyword)
  )
})

/** 图片原始像素到当前显示像素的换算比例，用于预览字号 */
const pageNumberScale = computed(() => fitScale.value * (zoom.value / 100))

/** CSS 字体族名统一加引号，避免含空格或特殊字符时解析失败 */
const fontFamilyCss = (family: string): string => (family ? `"${family}"` : 'inherit')

const pageNumberPreviewText = computed(() => pageNumberSettings.text.trim() || '页码')

const pageNumberPreviewStyle = computed(() => {
  const anchor = pageNumberAnchor.value
  if (!anchor) return null

  const family = currentFont.value?.family ?? pageNumberSettings.family
  const rotate = pageNumberSettings.direction === 'vertical' ? ' rotate(90deg)' : ''
  const sizePx = Number(pageNumberSettings.sizePx) || PAGE_NUMBER_DEFAULT_SIZE

  return {
    left: `${anchor.x * 100}%`,
    top: `${anchor.y * 100}%`,
    fontFamily: fontFamilyCss(family),
    fontSize: `${Math.max(2, sizePx * pageNumberScale.value)}px`,
    fontWeight: pageNumberSettings.bold ? '700' : '400',
    fontStyle: pageNumberSettings.italic ? 'italic' : 'normal',
    color: pageNumberSettings.color,
    transform: `translate(-50%, -50%)${rotate}`
  }
})

const loadSystemFonts = async (): Promise<void> => {
  if (fontsLoaded.value) return
  if (fontsRequest) return fontsRequest

  fontsLoading.value = true

  fontsRequest = (async (): Promise<void> => {
    try {
      const result = await window.api.listSystemFonts()
      if (!result.ok || !result.families?.length) {
        flashNotice(result.message || '读取系统字体失败')
        return
      }

      systemFonts.value = result.families
      fontsLoaded.value = true

      const stillValid = result.families.some((item) => item.id === pageNumberSettings.family)
      if (!stillValid) {
        pageNumberSettings.family = result.defaultId || result.families[0].id
      }
    } catch (error) {
      console.error(error)
      flashNotice('读取系统字体失败')
    } finally {
      fontsLoading.value = false
      fontsRequest = null
    }
  })()

  return fontsRequest
}

const updatePageNumberAnchor = (event: MouseEvent): void => {
  if (!pageNumberMoving.value) return
  const point = pointInFrame(event)
  if (point) pageNumberAnchor.value = point
}

const endPageNumberMove = (): void => {
  pageNumberMoving.value = false
  window.removeEventListener('mousemove', updatePageNumberAnchor)
  window.removeEventListener('mouseup', endPageNumberMove)
}

const startPageNumberMove = (event: MouseEvent): void => {
  if (!pageNumberMode.value || processing.value || event.button !== 0) return

  const point = pointInFrame(event)
  if (!point) return

  event.preventDefault()
  pageNumberAnchor.value = point
  pageNumberMoving.value = true
  window.addEventListener('mousemove', updatePageNumberAnchor)
  window.addEventListener('mouseup', endPageNumberMove)
}

const cancelPageNumber = (): void => {
  pageNumberMode.value = false
  pageNumberAnchor.value = null
  pageNumberCardOpen.value = false
  pageNumberMoving.value = false
  fontListOpen.value = false
  fontKeyword.value = ''
  window.removeEventListener('mousemove', updatePageNumberAnchor)
  window.removeEventListener('mouseup', endPageNumberMove)
}

const openPageNumber = (): void => {
  if (processing.value) return

  if (pageNumberMode.value) {
    cancelPageNumber()
    return
  }

  if (picking.value) cancelPick()
  if (manualMode.value) cancelManual()
  clearSelection()

  pageNumberMode.value = true
  pageNumberAnchor.value = { ...PAGE_NUMBER_DEFAULT_ANCHOR }
  pageNumberCardOpen.value = true
  pageNumberRange.value = hasMultiImageSelection.value ? 'selected' : 'current'

  // 默认页码为当前图像在档案中的位置（从 1 开始），每次打开都更新
  pageNumberSettings.text = String(Math.max(1, currentIndex.value + 1))

  void loadSystemFonts()
}

watch(hasMultiImageSelection, (multiple) => {
  if (multiple && pageNumberRange.value === 'to-last') pageNumberRange.value = 'selected'
  if (!multiple && pageNumberRange.value === 'selected') pageNumberRange.value = 'current'
})

const toggleFontList = (): void => {
  fontListOpen.value = !fontListOpen.value
  if (fontListOpen.value) fontKeyword.value = ''
}

const selectFont = (item: SystemFontFamilyInfo): void => {
  pageNumberSettings.family = item.id
  fontListOpen.value = false
  fontKeyword.value = ''

  // 新字体不支持粗体/斜体时，自动取消对应字形，避免出现伪样式
  if (!item.hasBold) pageNumberSettings.bold = false
  if (!item.hasItalic) pageNumberSettings.italic = false
}

const toggleBold = (): void => {
  if (!currentFont.value?.hasBold) {
    flashNotice('所选字体没有粗体字形，无法启用粗体')
    return
  }
  pageNumberSettings.bold = !pageNumberSettings.bold
}

const toggleItalic = (): void => {
  if (!currentFont.value?.hasItalic) {
    flashNotice('所选字体没有斜体字形，无法启用斜体')
    return
  }
  pageNumberSettings.italic = !pageNumberSettings.italic
}

const setPageNumberDirection = (direction: 'horizontal' | 'vertical'): void => {
  pageNumberSettings.direction = direction
}

const applyPageNumber = async (): Promise<void> => {
  const target = image.value
  const anchor = pageNumberAnchor.value

  if (!target || processing.value || !pageNumberMode.value) return

  const text = pageNumberSettings.text.trim()
  if (!text) {
    flashNotice('请输入页码内容')
    return
  }

  if (!pageNumberSettings.family) {
    flashNotice('请选择页码字体')
    return
  }

  if (!anchor) {
    flashNotice('请先在图片上点击确定页码位置')
    return
  }

  const sizePx = Number(pageNumberSettings.sizePx)
  if (
    !Number.isFinite(sizePx) ||
    sizePx < PAGE_NUMBER_MIN_SIZE ||
    sizePx > PAGE_NUMBER_MAX_SIZE
  ) {
    flashNotice(`字号需在 ${PAGE_NUMBER_MIN_SIZE}~${PAGE_NUMBER_MAX_SIZE} 像素之间`)
    return
  }

  const range = pageNumberRange.value
  const archiveImages = imageStore.imagesOf(target.arcId)
  let targets: EditableImage[]

  if (range === 'selected') {
    if (!hasMultiImageSelection.value) {
      flashNotice('请先在左侧列表中多选图像')
      return
    }
    targets = [...selectedImages.value]
  } else if (range === 'to-last') {
    if (hasMultiImageSelection.value) {
      flashNotice('存在多选时不能使用“当前页至末页”，请选择“选中页”')
      return
    }
    const currentArchiveIndex = archiveImages.findIndex((item) => item.id === target.id)
    if (currentArchiveIndex < 0) return
    targets = archiveImages.slice(currentArchiveIndex)
  } else {
    targets = [target]
  }

  const sequential = range !== 'current'
  const startPageNumber = sequential ? Number(text) : 0
  if (
    sequential &&
    (!/^\d+$/.test(text) ||
      !Number.isSafeInteger(startPageNumber) ||
      !Number.isSafeInteger(startPageNumber + targets.length - 1))
  ) {
    flashNotice('批量插入时，页码内容请输入有效的非负整数')
    return
  }

  const settings = {
    family: pageNumberSettings.family,
    bold: pageNumberSettings.bold,
    italic: pageNumberSettings.italic,
    sizePx,
    color: pageNumberSettings.color,
    direction: pageNumberSettings.direction
  }

  let completed = 0
  const failures: string[] = []

  processing.value = true
  try {
    // 批量模式先度量当前页的可见文字右/下边缘距离，其他页面沿用相同像素边距
    let margins: { rightMarginPx: number; bottomMarginPx: number } | null = null
    if (sequential) {
      const measured = await window.api.composePageNumber({
        dataUrl: target.dataUrl,
        text,
        ...settings,
        anchorX: anchor.x,
        anchorY: anchor.y,
        measureOnly: true
      })

      if (
        !measured.ok ||
        measured.rightMarginPx === undefined ||
        measured.bottomMarginPx === undefined
      ) {
        flashNotice(measured.message || '读取当前页页码位置失败')
        return
      }

      margins = {
        rightMarginPx: measured.rightMarginPx,
        bottomMarginPx: measured.bottomMarginPx
      }
    }

    for (let index = 0; index < targets.length; index += 1) {
      const item = targets[index]
      await imageStore.ensureImageData(item.id)
      const latest = imageStore.find(item.id) ?? item

      if (!latest.dataUrl) {
        failures.push(`${latest.name}：无法读取图像`)
        continue
      }

      const result = await window.api.composePageNumber({
        dataUrl: latest.dataUrl,
        text: sequential ? String(startPageNumber + index) : text,
        ...settings,
        anchorX: anchor.x,
        anchorY: anchor.y,
        ...(margins ?? {})
      })

      if (!result.ok || !result.dataUrl) {
        failures.push(`${latest.name}：${result.message || '插入失败'}`)
        continue
      }

      const done = await persistState(latest, result.dataUrl, latest.rotation, '插入页码')
      if (done) completed += 1
      else failures.push(`${latest.name}：写入临时文件夹失败`)
    }

    cancelPageNumber()
    if (failures.length) {
      flashNotice(`已保存 ${completed} 张，${failures.length} 张失败。${failures[0]}`)
    } else {
      flashNotice(
        completed === 1
          ? '已插入页码，结果已保存到临时文件夹'
          : `已为 ${completed} 张图像插入页码，结果已保存到临时文件夹`
      )
    }
  } catch (error) {
    console.error(error)
    flashNotice(completed ? `已保存 ${completed} 张，其余图像插入失败` : '插入页码失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const hasSelection = computed(() => {
  const current = selection.value
  return !!current && current.w > 0 && current.h > 0
})

const selectionStyle = computed(() => {
  const current = selection.value
  if (!current || !hasSelection.value) return null

  return {
    left: `${current.x * 100}%`,
    top: `${current.y * 100}%`,
    width: `${current.w * 100}%`,
    height: `${current.h * 100}%`
  }
})

const selectionSize = computed(() => {
  const current = selection.value
  const img = imgRef.value
  if (!current || !img || !hasSelection.value) return ''
  return `${Math.round(current.w * img.naturalWidth)} × ${Math.round(current.h * img.naturalHeight)}`
})

const clearSelection = (): void => {
  selection.value = null
}

const lineStyle = computed(() => {
  const current = linePoints.value
  if (!current) return null

  return {
    x1: current.x1 * 100,
    y1: current.y1 * 100,
    x2: current.x2 * 100,
    y2: current.y2 * 100
  }
})

const lineAngle = computed(() => {
  const current = linePoints.value
  const img = imgRef.value
  if (!current || !img) return 0

  const dx = (current.x2 - current.x1) * img.naturalWidth
  const dy = (current.y2 - current.y1) * img.naturalHeight
  if (!dx && !dy) return 0

  const raw = (Math.atan2(dy, dx) * 180) / Math.PI
  if (raw > 90) return raw - 180
  if (raw <= -90) return raw + 180
  return raw
})

const lineAngleText = computed(() => `${Math.abs(lineAngle.value).toFixed(2)}°`)

const resolution = ref({ width: 0, height: 0 })

const resolutionText = computed(() =>
  resolution.value.width && resolution.value.height
    ? `${resolution.value.width} × ${resolution.value.height} 像素`
    : ''
)

// 当前图片"处理版本"的真实文件大小：
// 优先用 saveTempImage 返回的 currentSize；没有则 stat 临时文件；都没有 fallback 原始大小
const currentImageSize = computed((): number => {
  const target = image.value
  if (!target) return 0
  if (typeof target.currentSize === 'number') return target.currentSize
  return target.size
})

// 首次进入 ImageEditView 时，如果图片已有 tempPath 但还没 currentSize（历史遗留数据），
// 异步 stat 一下真实大小存进去。编辑 / 恢复时 persistState / restoreState 已经自动处理。
watch(
  () => [image.value?.id, image.value?.tempPath, image.value?.currentSize] as const,
  async ([id, tempPath, currentSize]) => {
    if (!id || !tempPath || typeof currentSize === 'number') return
    try {
      const stat = (await window.api.batchStatTempImages({ paths: [tempPath] })) as Record<
        string,
        number
      >
      const size = stat[tempPath]
      if (typeof size === 'number') {
        imageStore.update(id, { currentSize: size })
      }
    } catch {
      /* 忽略 */
    }
  },
  { immediate: true }
)

const syncResolution = (): void => {
  const img = imgRef.value
  if (!img || !img.naturalWidth || !img.naturalHeight) {
    resolution.value = { width: 0, height: 0 }
    return
  }

  resolution.value = { width: img.naturalWidth, height: img.naturalHeight }
  computeFitScale()
}

// 浏览器解码后无法还原源文件位深度，需由主进程读取文件头
const bitDepthText = ref('')
let bitDepthToken = 0

const refreshBitDepth = async (): Promise<void> => {
  const target = image.value
  if (!target) return

  // historyIndex === 0 表示当前显示的是"原始图片"历史版本，显示原始文件的位深度；
  // 其余情况显示当前处理版本临时文件的位深度。
  const showingOriginal = target.historyIndex === 0
  const source = showingOriginal
    ? target.path && !target.path.includes('#page=')
      ? target.path
      : target.tempPath
    : target.tempPath

  const token = ++bitDepthToken

  if (!source) {
    bitDepthText.value = ''
    return
  }

  const result = await window.api.getImageBitDepth({ path: source })
  if (token !== bitDepthToken) return

  bitDepthText.value =
    result.ok && result.depth
      ? `${result.depth} 位${result.colorMode ? `（${result.colorMode}）` : ''}`
      : ''
}

const MIN_ZOOM = 10
const MAX_ZOOM = 300
const ZOOM_STEP = 10
const ZOOM_FIT = 100
const STAGE_PADDING = 20
const VIEWPORT_PADDING = 8

const zoom = ref(ZOOM_FIT)
const zoomDragging = ref(false)
const zoomTrackRef = ref<HTMLElement | null>(null)
const fitScale = ref(1)
let stageObserver: ResizeObserver | null = null

const clampZoom = (value: number): number =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value)))

const setZoom = (value: number): void => {
  zoom.value = clampZoom(value)
}

const stepZoom = (delta: number): void => setZoom(zoom.value + delta)

const zoomRatio = computed(() => (zoom.value - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM))

const fitRatio = computed(() => (ZOOM_FIT - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM))

const computeFitScale = (): void => {
  const stage = stageRef.value
  const width = resolution.value.width
  const height = resolution.value.height
  if (!stage || !width || !height) return

  const availableWidth = Math.max(1, stage.clientWidth - STAGE_PADDING * 2 - VIEWPORT_PADDING)
  const availableHeight = Math.max(1, stage.clientHeight - STAGE_PADDING * 2 - VIEWPORT_PADDING)

  fitScale.value = Math.min(1, availableWidth / width, availableHeight / height)
}

const observeStage = (): void => {
  stageObserver?.disconnect()
  const stage = stageRef.value
  if (!stage) return

  stageObserver = new ResizeObserver(() => computeFitScale())
  stageObserver.observe(stage)
}

const frameStyle = computed(() => {
  const width = resolution.value.width
  const height = resolution.value.height
  if (!width || !height) return {}

  const scale = fitScale.value * (zoom.value / 100)
  return {
    width: `${Math.round(width * scale)}px`,
    height: `${Math.round(height * scale)}px`
  }
})

const handleWheel = (event: WheelEvent): void => {
  if (!event.ctrlKey) return

  event.preventDefault()
  stepZoom(event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)
}

const updateZoomFromPointer = (event: MouseEvent): void => {
  const track = zoomTrackRef.value
  if (!track) return

  const rect = track.getBoundingClientRect()
  if (!rect.height) return

  const ratio = Math.min(1, Math.max(0, 1 - (event.clientY - rect.top) / rect.height))
  setZoom(MIN_ZOOM + ratio * (MAX_ZOOM - MIN_ZOOM))
}

const endZoomDrag = (): void => {
  zoomDragging.value = false
  window.removeEventListener('mousemove', updateZoomFromPointer)
  window.removeEventListener('mouseup', endZoomDrag)
}

const startZoomDrag = (event: MouseEvent): void => {
  if (event.button !== 0) return

  event.preventDefault()
  event.stopPropagation()
  zoomDragging.value = true
  updateZoomFromPointer(event)

  window.addEventListener('mousemove', updateZoomFromPointer)
  window.addEventListener('mouseup', endZoomDrag)
}

const handleZoomKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    stepZoom(ZOOM_STEP)
    return
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    stepZoom(-ZOOM_STEP)
    return
  }

  if (event.key === 'Home') {
    event.preventDefault()
    setZoom(MAX_ZOOM)
    return
  }

  if (event.key === 'End') {
    event.preventDefault()
    setZoom(MIN_ZOOM)
  }
}

const pointInFrame = (event: MouseEvent): { x: number; y: number } | null => {
  const frame = frameRef.value
  if (!frame) return null

  const rect = frame.getBoundingClientRect()
  if (!rect.width || !rect.height) return null

  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  }
}

const updateSelection = (event: MouseEvent): void => {
  const origin = dragOrigin
  const point = pointInFrame(event)
  if (!origin || !point) return

  selection.value = {
    x: Math.min(origin.x, point.x),
    y: Math.min(origin.y, point.y),
    w: Math.abs(origin.x - point.x),
    h: Math.abs(origin.y - point.y)
  }
}

const endSelect = (event: MouseEvent): void => {
  window.removeEventListener('mousemove', updateSelection)
  window.removeEventListener('mouseup', endSelect)

  const start = dragStartClient
  updateSelection(event)
  dragging.value = false
  dragOrigin = null
  dragStartClient = null

  if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < MIN_SELECTION_PX) {
    clearSelection()
    return
  }

  // 字段框选模式：松开鼠标后直接对所选区域做 OCR
  if (ocrFieldId.value) {
    void applyOcrToField()
  }
}

const startSelect = (event: MouseEvent): void => {
  if (pageNumberMode.value) {
    startPageNumberMove(event)
    return
  }

  if (manualMode.value) {
    startLine(event)
    return
  }

  if (picking.value || processing.value || event.button !== 0) return

  const point = pointInFrame(event)
  if (!point) return

  event.preventDefault()
  dragOrigin = point
  dragStartClient = { x: event.clientX, y: event.clientY }
  dragging.value = true
  selection.value = { x: point.x, y: point.y, w: 0, h: 0 }

  window.addEventListener('mousemove', updateSelection)
  window.addEventListener('mouseup', endSelect)
}

const updateLine = (event: MouseEvent): void => {
  const origin = lineOrigin
  const point = pointInFrame(event)
  if (!origin || !point) return

  linePoints.value = { x1: origin.x, y1: origin.y, x2: point.x, y2: point.y }
}

const endLine = (event: MouseEvent): void => {
  window.removeEventListener('mousemove', updateLine)
  window.removeEventListener('mouseup', endLine)

  updateLine(event)
  lineDrawing.value = false
  lineOrigin = null

  const frame = frameRef.value
  const current = linePoints.value
  if (!frame || !current) {
    linePoints.value = null
    return
  }

  const rect = frame.getBoundingClientRect()
  const length = Math.hypot(
    (current.x2 - current.x1) * rect.width,
    (current.y2 - current.y1) * rect.height
  )

  if (length < MIN_LINE_PX) {
    linePoints.value = null
    flashNotice('所画直线太短，请按住鼠标左键拖出一条更长的直线')
    return
  }

  void applyManualLine(lineAngle.value)
}

const applyManualLine = async (angle: number): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  processing.value = true
  try {
    const result = await deskewImageByLineAngle(target.dataUrl, angle, batchBgColor.value)

    if (!result.changed) {
      cancelManual()
      flashNotice(`检测到倾斜角 ${Math.abs(angle).toFixed(2)}°，接近 0°，无需校正`)
      return
    }

    const correction = Math.abs(angle).toFixed(2)
    const rotation = Number(((target.rotation + result.angle + 360) % 360).toFixed(1))
    const done = await persistState(target, result.dataUrl, rotation, `手动校正倾斜 ${correction}°`)

    cancelManual()
    flashNotice(
      done
        ? `已按所画直线校正倾斜 ${correction}°，结果已保存到临时文件夹`
        : '写入临时文件夹失败，校正结果未生效'
    )
  } catch (error) {
    console.error(error)
    cancelManual()
    flashNotice('手动校正失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const cancelManual = (): void => {
  manualMode.value = false
  lineDrawing.value = false
  linePoints.value = null
  lineOrigin = null
  window.removeEventListener('mousemove', updateLine)
  window.removeEventListener('mouseup', endLine)
}

const startLine = (event: MouseEvent): void => {
  if (processing.value || event.button !== 0) return

  const point = pointInFrame(event)
  if (!point) return

  event.preventDefault()
  lineOrigin = point
  lineDrawing.value = true
  linePoints.value = { x1: point.x, y1: point.y, x2: point.x, y2: point.y }

  window.addEventListener('mousemove', updateLine)
  window.addEventListener('mouseup', endLine)
}

const toggleManual = (): void => {
  if (processing.value) return

  if (manualMode.value) {
    cancelManual()
    return
  }

  if (picking.value) cancelPick()
  clearSelection()
  manualMode.value = true
  linePoints.value = null
}

const canUndo = computed(() => (image.value ? image.value.historyIndex > 0 : false))

const canRedo = computed(() => {
  const target = image.value
  if (!target) return false
  return target.historyIndex >= 0 && target.historyIndex < target.history.length - 1
})

const undoHint = computed(() => {
  const target = image.value
  if (!target || !canUndo.value) return '已经是第一步，无法继续恢复'
  return `回到：${target.history[target.historyIndex - 1].label}`
})

const redoHint = computed(() => {
  const target = image.value
  if (!target || !canRedo.value) return '没有可以重做的操作'
  return `前进到：${target.history[target.historyIndex + 1].label}`
})

const undoDisabled = computed(() => processing.value || picking.value || !canUndo.value)

const redoDisabled = computed(() => processing.value || picking.value || !canRedo.value)

const hoverHex = computed(() => {
  const color = hoverColor.value
  if (!color) return ''
  const toHex = (value: number): string => value.toString(16).padStart(2, '0').toUpperCase()
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`
})

const hoverRgb = computed(() =>
  hoverColor.value ? `rgb(${hoverColor.value.r}, ${hoverColor.value.g}, ${hoverColor.value.b})` : ''
)

const flashNotice = (text: string): void => {
  notice.value = text
  window.setTimeout(() => {
    notice.value = ''
  }, 2600)
}

const cancelPick = (): void => {
  picking.value = false
  sampler.value = null
  hoverColor.value = null
}

const startPick = async (): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  if (picking.value) {
    cancelPick()
    return
  }

  processing.value = true
  try {
    sampler.value = await createPixelSampler(target.dataUrl)
    picking.value = true
    hoverColor.value = null
  } catch (error) {
    console.error(error)
    cancelPick()
    flashNotice('读取图片像素失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const toPixel = (event: MouseEvent): { x: number; y: number } | null => {
  const img = imgRef.value
  const current = sampler.value
  if (!img || !current) return null

  const rect = img.getBoundingClientRect()
  if (!rect.width || !rect.height) return null

  const x = Math.floor(((event.clientX - rect.left) / rect.width) * current.width)
  const y = Math.floor(((event.clientY - rect.top) / rect.height) * current.height)

  if (x < 0 || y < 0 || x >= current.width || y >= current.height) return null

  return { x, y }
}

const handleCanvasMove = (event: MouseEvent): void => {
  if (!picking.value) return

  const current = sampler.value
  const point = toPixel(event)

  if (!current || !point) {
    hoverColor.value = null
    return
  }

  const color = samplePixel(current, point.x, point.y)
  if (!color) {
    hoverColor.value = null
    return
  }

  hoverColor.value = { r: color.r, g: color.g, b: color.b }

  const stage = stageRef.value
  if (!stage) return

  const stageRect = stage.getBoundingClientRect()
  const boxWidth = 136
  const boxHeight = 84
  const offset = 18

  pickerPos.value = {
    x: Math.min(
      Math.max(8, event.clientX - stageRect.left + offset),
      Math.max(8, stageRect.width - boxWidth - 8)
    ),
    y: Math.min(
      Math.max(8, event.clientY - stageRect.top + offset),
      Math.max(8, stageRect.height - boxHeight - 8)
    )
  }
}

const handleCanvasLeave = (): void => {
  hoverColor.value = null
}

const handleCanvasClick = async (event: MouseEvent): Promise<void> => {
  if (!picking.value || processing.value) return

  const current = sampler.value
  const point = toPixel(event)
  const target = image.value

  if (!current || !point || !target) return

  const color = samplePixel(current, point.x, point.y)
  if (!color) return

  processing.value = true
  try {
    const result = removeSimilarColor(current, color, COLOR_TOLERANCE, batchBgColor.value)

    if (!result.changed) {
      flashNotice('该颜色附近没有可替换的像素，请换一个位置点击')
      return
    }

    const saved = await persistState(
      target,
      result.dataUrl,
      target.rotation,
      `去色 #${color.r.toString(16).padStart(2, '0').toUpperCase()}${color.g
        .toString(16)
        .padStart(2, '0')
        .toUpperCase()}${color.b.toString(16).padStart(2, '0').toUpperCase()}`
    )

    cancelPick()
    flashNotice(
      saved
        ? `已将 ${result.changed} 个相近像素置为底色，结果已保存到临时文件夹`
        : '写入临时文件夹失败，去色结果未生效'
    )
  } catch (error) {
    console.error(error)
    flashNotice('去色失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const handleKeydown = (event: KeyboardEvent): void => {
  const target = event.target as HTMLElement | null
  if (
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  ) {
    return
  }

  if (target && target.closest('.zoom-control')) return

  if (event.key === 'Escape') {
    if (manualMode.value) cancelManual()
    else if (picking.value) cancelPick()
    else if (pageNumberMode.value) cancelPageNumber()
    else if (ocrFieldId.value) cancelOcrField()
    else if (hasSelection.value) clearSelection()
    return
  }

  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    event.preventDefault()
    goPrev()
    return
  }

  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    event.preventDefault()
    goNext()
  }
}

const stopDragListeners = (): void => {
  window.removeEventListener('mousemove', updateSelection)
  window.removeEventListener('mouseup', endSelect)
}

interface ArcFieldDef {
  id: string
  batId: string
  sortNo: number
  fieldName: string
  fieldType: string
  isRequired: number
  defaultValue: string
  memo: string
}

const fieldDefs = ref<ArcFieldDef[]>([])
const fieldValues = reactive<Record<string, string>>({})
const fieldsLoading = ref(false)
const fieldsSaving = ref(false)
const fieldsMessage = ref('')
const ocrFieldId = ref('')
const ocrRecognizing = ref(false)
// 字段多行编辑：记录当前正在编辑的字段 id 及草稿值
const editingFieldId = ref('')
const editingFieldDraft = ref('')
// 当前已加载字段值对应的档案，以及加载时的数据库快照（用于自动保存差异判断）
const loadedArcId = ref('')
const loadedFieldDefs = ref<ArcFieldDef[]>([])
const fieldsBaseline = ref<Record<string, string>>({})
let fieldsFlushPromise: Promise<void> | null = null

interface FieldSyncItem {
  batFieldId: string
  fieldName: string
  fieldValue: string
}

const buildFieldSyncItems = (defs: ArcFieldDef[]): FieldSyncItem[] =>
  defs.map((field) => ({
    batFieldId: field.id,
    fieldName: field.fieldName,
    fieldValue: (fieldValues[field.id] ?? '').trim()
  }))

const applyFieldBaseline = (items: Array<{ batFieldId: string; fieldValue: string }>): void => {
  const next: Record<string, string> = {}
  for (const item of items) next[item.batFieldId] = item.fieldValue
  fieldsBaseline.value = next
}

/** 自动保存：与已加载的数据库快照比较，有变化才提交；空值由主进程删除已有行 */
const flushArchiveFields = async (): Promise<void> => {
  const arcId = loadedArcId.value
  if (!arcId || fieldsLoading.value || !loadedFieldDefs.value.length) return

  if (fieldsFlushPromise) await fieldsFlushPromise

  const items = buildFieldSyncItems(loadedFieldDefs.value)
  const changed = items.some(
    (item) => (fieldsBaseline.value[item.batFieldId] ?? '') !== item.fieldValue
  )
  if (!changed) return

  fieldsFlushPromise = (async (): Promise<void> => {
    try {
      const result = await window.api.syncArcFieldValue({ arcId, items })
      if (result.ok) {
        applyFieldBaseline(items)
      } else {
        console.error('自动保存档案字段失败：', result.message)
      }
    } catch (error) {
      console.error('自动保存档案字段失败：', error)
    } finally {
      fieldsFlushPromise = null
    }
  })()

  await fieldsFlushPromise
}

const loadArchiveFields = async (): Promise<void> => {
  const target = image.value
  if (!target || !imageStore.batId) {
    await flushArchiveFields()
    loadedArcId.value = ''
    loadedFieldDefs.value = []
    fieldsBaseline.value = {}
    fieldDefs.value = []
    return
  }

  // 切换档案前，先自动保存上一份档案的字段值
  if (loadedArcId.value && loadedArcId.value !== target.arcId) {
    await flushArchiveFields()
  }

  ocrFieldId.value = ''
  editingFieldId.value = ''
  editingFieldDraft.value = ''
  fieldsLoading.value = true
  fieldsMessage.value = ''
  try {
    const [defs, values] = await Promise.all([
      window.api.listBatArcFieldInfo({ batId: imageStore.batId }),
      window.api.listArcFieldValue({ arcId: target.arcId })
    ])

    fieldDefs.value = defs.ok ? (defs.items ?? []) : []

    for (const key of Object.keys(fieldValues)) {
      delete fieldValues[key]
    }

    const dbItems = values.ok ? (values.items ?? []) : []
    for (const item of dbItems) {
      fieldValues[item.batFieldId] = item.fieldValue
    }

    // 该档案尚无任何字段值记录时，用字段默认值预填输入框；已有记录则不再加载默认值
    if (!dbItems.length) {
      for (const field of fieldDefs.value) {
        const defaultValue = field.defaultValue ?? ''
        if (defaultValue) fieldValues[field.id] = defaultValue
      }
    }

    applyFieldBaseline(dbItems)
    loadedArcId.value = target.arcId
    loadedFieldDefs.value = fieldDefs.value.map((field) => ({ ...field }))
  } catch (error) {
    console.error(error)
  } finally {
    fieldsLoading.value = false
  }
}

const saveArchiveFields = async (): Promise<void> => {
  const target = image.value
  if (!target || fieldsSaving.value || fieldsLoading.value) return

  // “是否必须”仅作提示，未填写也允许保存
  fieldsSaving.value = true
  fieldsMessage.value = ''
  try {
    const items = buildFieldSyncItems(fieldDefs.value)
    const result = await window.api.syncArcFieldValue({ arcId: target.arcId, items })

    if (result.ok) {
      if (loadedArcId.value === target.arcId) applyFieldBaseline(items)
      fieldsMessage.value = '档案字段已保存'
    } else {
      fieldsMessage.value = result.message || '保存失败'
    }
  } catch (error) {
    fieldsMessage.value = error instanceof Error ? error.message : '保存失败'
  } finally {
    fieldsSaving.value = false
  }
}

const cancelOcrField = (): void => {
  if (!ocrFieldId.value) return
  ocrFieldId.value = ''
  clearSelection()
  fieldsMessage.value = ''
}

/** 进入某字段的多行编辑模式 */
const startFieldEdit = (fieldId: string): void => {
  // 先退出框选模式
  if (ocrFieldId.value && ocrFieldId.value !== fieldId) {
    ocrFieldId.value = ''
  }
  editingFieldId.value = fieldId
  editingFieldDraft.value = fieldValues[fieldId] ?? ''
}

/** 确认多行编辑：写回字段值 */
const confirmFieldEdit = (): void => {
  if (!editingFieldId.value) return
  fieldValues[editingFieldId.value] = editingFieldDraft.value
  editingFieldId.value = ''
  editingFieldDraft.value = ''
}

/** 取消多行编辑：丢弃草稿 */
const cancelFieldEdit = (): void => {
  editingFieldId.value = ''
  editingFieldDraft.value = ''
}

/** 点击字段后的“框选”按钮：进入/退出该字段的取字模式 */
const toggleOcrField = (fieldId: string): void => {
  if (ocrRecognizing.value || processing.value) return

  if (ocrFieldId.value === fieldId) {
    cancelOcrField()
    return
  }

  ocrFieldId.value = fieldId
  clearSelection()
  const field = fieldDefs.value.find((item) => item.id === fieldId)
  fieldsMessage.value = `请在图像上框选要识别到「${field?.fieldName ?? '当前字段'}」的文字`
}

const applyOcrToField = async (): Promise<void> => {
  const target = image.value
  const region = selection.value
  const fieldId = ocrFieldId.value
  if (!target || !region || !fieldId || ocrRecognizing.value) return

  ocrRecognizing.value = true
  fieldsMessage.value = '正在识别所选文字…'
  try {
    const cropped = await cropRegionDataUrl(target.dataUrl, region)
    const result = await window.api.recognizeRegion({ dataUrl: cropped })
    if (!result.ok) {
      fieldsMessage.value = result.message || '识别失败，请重新框选'
      flashNotice(fieldsMessage.value)
      return
    }

    const text = (result.text ?? '').trim()
    if (!text) {
      fieldsMessage.value = '未识别到文字，请重新框选'
      return
    }

    fieldValues[fieldId] = (fieldValues[fieldId] ?? '') + text // 合并识别到的文字 text
    fieldsMessage.value = '已识别文字并填入字段，请核对'
    flashNotice('已识别文字并填入字段')
  } catch (error) {
    console.error(error)
    fieldsMessage.value = '识别失败，请稍后重试'
  } finally {
    ocrRecognizing.value = false
    ocrFieldId.value = ''
    clearSelection()
  }
}

const bindKeydown = (): void => {
  window.addEventListener('keydown', handleKeydown)
}

const unbindKeydown = (): void => {
  window.removeEventListener('keydown', handleKeydown)
}

const HOTKEY_SCOPE = 'image-edit'

const hotkeysActive = ref(false)

/** 图片信息面板是否展开（默认折叠） */
const imageInfoExpanded = ref(false)

/** 该按钮已配置的快捷键（未配置返回空字符串，tooltip 中不显示） */
const hotkeyTip = (actionKey: string): string =>
  formatAccelerator(hotkeyStore.bindingsOf(IMG_PROC_CATEGORY)[actionKey])

const registerActionHotkeys = (): void => {
  hotkeys.deleteScope(HOTKEY_SCOPE, HOTKEY_SCOPE)

  const bindings = hotkeyStore.bindingsOf(IMG_PROC_CATEGORY)

  for (const action of actions) {
    const accelerator = bindings[action.key]
    if (!accelerator) continue

    const combo = acceleratorToHotkeysJs(accelerator)
    if (!combo) continue

    hotkeys(combo, { scope: HOTKEY_SCOPE }, (event) => {
      if (!image.value || isActionDisabled(action.key)) return
      event.preventDefault()
      handleAction(action)
    })
  }

  hotkeys.setScope(HOTKEY_SCOPE)
}

const activateHotkeys = async (): Promise<void> => {
  hotkeysActive.value = true
  await hotkeyStore.load()
  if (!hotkeysActive.value) return
  registerActionHotkeys()
}

const deactivateHotkeys = (): void => {
  hotkeysActive.value = false
  hotkeys.deleteScope(HOTKEY_SCOPE)
  hotkeys.setScope('all')
}

watch(
  () => hotkeyStore.state.revision,
  () => {
    if (hotkeysActive.value) registerActionHotkeys()
  }
)

onMounted(() => {
  bindKeydown()
  void activateHotkeys()
  void imageStore.ensureImageData(String(route.params.id))
  void loadArchiveFields()
  void loadBatchInfo()
  void refreshBitDepth()
  void nextTick(() => {
    observeStage()
    syncResolution()
  })
})

// 作为标签页被缓存时：失活解绑全局快捷键，重新激活后恢复并同步档案状态
onActivated(() => {
  bindKeydown()
  void activateHotkeys()
  const target = image.value
  if (target?.arcId) imageStore.selectArchive(target.arcId)
  void imageStore.ensureImageData(String(route.params.id))
  void refreshBitDepth()
  void nextTick(() => {
    observeStage()
    syncResolution()
  })
})

onDeactivated(() => {
  unbindKeydown()
  deactivateHotkeys()
  void flushArchiveFields()
})

onUnmounted(() => {
  unbindKeydown()
  deactivateHotkeys()
  void flushArchiveFields()
  stageObserver?.disconnect()
  stageObserver = null
  endZoomDrag()
  stopDragListeners()
  cancelManual()
})

watch(
  () => route.params.id,
  () => {
    if (picking.value) cancelPick()
    if (manualMode.value) cancelManual()
    if (pageNumberMode.value) cancelPageNumber()
    clearSelection()
    void imageStore.ensureImageData(String(route.params.id))
  }
)

// 档案字段跟随当前档案而非当前图像：仅在档案变化时重新加载
watch(
  () => image.value?.arcId,
  (arcId, prevArcId) => {
    if (!arcId || arcId === prevArcId) return
    void loadArchiveFields()
  }
)

watch(
  () => image.value?.dataUrl,
  () => {
    clearSelection()
    if (manualMode.value) cancelManual()
    if (pageNumberMode.value) cancelPageNumber()
    void refreshBitDepth()
    void nextTick(syncResolution)
  }
)

// 切换历史版本（historyIndex 变化）时也刷新位深度——原始版本显示原始位深度，
// 处理后版本显示当前临时文件的位深度
watch(
  () => image.value?.historyIndex,
  (idx, prev) => {
    if (idx === undefined || idx === prev) return
    void refreshBitDepth()
  }
)

const goBack = async (): Promise<void> => {
  await flushArchiveFields()
  const to = { name: 'images' }
  markTabReplace(router.resolve(to).path)
  router.push(to)
}

const findCurrentArchiveIndex = (): number => {
  const current = image.value
  if (!current) return -1
  return imageStore.archives.findIndex((item) => item.id === current.arcId)
}

const goArchiveByOffset = async (offset: 1 | -1): Promise<void> => {
  const idx = findCurrentArchiveIndex()
  const archives = imageStore.archives

  let targetIdx = idx + offset
  if (targetIdx < 0) {
    flashNotice('已经是第一份档案')
    return
  }
  if (targetIdx >= archives.length) {
    flashNotice('已经是最后一份档案')
    return
  }

  while (targetIdx >= 0 && targetIdx < archives.length) {
    const targetArchive = archives[targetIdx]
    let targetImages = imageStore.imagesOf(targetArchive.id)

    // 内存中没有时，尝试从数据库补齐统计，避免因未加载而误判为空
    if (!targetImages.length) {
      await imageStore.ensureArchiveLoaded(targetArchive.id)
      targetImages = imageStore.imagesOf(targetArchive.id)
    }

    if (targetImages.length) {
      imageStore.selectArchive(targetArchive.id)
      const to = { name: 'image-edit', params: { id: targetImages[0].id } }
      markTabReplace(router.resolve(to).path)
      router.push(to)
      return
    }

    // 沿切换方向跳过空档案，继续寻找有图档案
    targetIdx += offset
  }

  flashNotice(offset < 0 ? '前面的档案内均无图像' : '后面的档案内均无图像')
}

const goPrevArchive = (): void => {
  void goArchiveByOffset(-1)
}

const goNextArchive = (): void => {
  void goArchiveByOffset(1)
}

const prevArchiveDisabled = computed(() => findCurrentArchiveIndex() <= 0)

const nextArchiveDisabled = computed(() => {
  const idx = findCurrentArchiveIndex()
  return idx < 0 || idx >= imageStore.archives.length - 1
})

const prevArchiveHint = computed(() => {
  const idx = findCurrentArchiveIndex()
  if (idx <= 0) return '已是第一份档案'
  const prev = imageStore.archives[idx - 1]
  const count = imageStore.countOf(prev.id)
  return `上一份档案：${prev.name}${count ? `（${count} 张）` : '（暂无图片）'}`
})

const nextArchiveHint = computed(() => {
  const idx = findCurrentArchiveIndex()
  if (idx < 0 || idx >= imageStore.archives.length - 1) return '已是最后一份档案'
  const next = imageStore.archives[idx + 1]
  const count = imageStore.countOf(next.id)
  return `下一份档案：${next.name}${count ? `（${count} 张）` : '（暂无图片）'}`
})

const openImage = (target?: EditableImage): void => {
  if (!target) return
  const to = { name: 'image-edit', params: { id: target.id } }
  markTabReplace(router.resolve(to).path)
  router.push(to)
}

const goPrev = (): void => openImage(prevImage.value)

const goNext = (): void => openImage(nextImage.value)

// ---------- 批次树 ----------

/** 默认展开的档案集合：进入页面后仅自动展开当前档案 */
const expandedArchives = ref<Set<string>>(new Set())

/** 某档案是否展开 */
const isArchiveExpanded = (arcId: string): boolean => expandedArchives.value.has(arcId)

/** 展开 / 折叠档案 */
const toggleArchiveExpand = (arcId: string): void => {
  if (expandedArchives.value.has(arcId)) {
    expandedArchives.value.delete(arcId)
  } else {
    expandedArchives.value.add(arcId)
    // 展开时确保该档案的图像已从数据库加载
    void imageStore.ensureArchiveLoaded(arcId)
  }
}

/** 点击树中的图像项：普通点击切换图像，Ctrl/Shift 仅在当前档案内多选 */
const handleTreeImageClick = (target: EditableImage, event: MouseEvent): void => {
  const multiSelect = event.ctrlKey || event.metaKey
  const rangeSelect = event.shiftKey

  if ((multiSelect || rangeSelect) && target.arcId !== image.value?.arcId) {
    flashNotice('不能跨档案多选图像')
    return
  }

  if (rangeSelect) {
    const archiveImages = imageStore.imagesOf(target.arcId)
    const anchorId = selectionAnchorId.value || image.value?.id || target.id
    const anchorIndex = archiveImages.findIndex((item) => item.id === anchorId)
    const targetIndex = archiveImages.findIndex((item) => item.id === target.id)
    const start = anchorIndex >= 0 ? Math.min(anchorIndex, targetIndex) : targetIndex
    const end = anchorIndex >= 0 ? Math.max(anchorIndex, targetIndex) : targetIndex
    selectedImageIds.value = archiveImages.slice(start, end + 1).map((item) => item.id)
    return
  }

  if (multiSelect) {
    selectedImageIds.value = isTreeImageSelected(target.id)
      ? selectedImageIds.value.filter((id) => id !== target.id)
      : [...selectedImageIds.value, target.id]
    selectionAnchorId.value = target.id
    return
  }

  selectedImageIds.value = [target.id]
  selectionAnchorId.value = target.id

  if (target.arcId !== imageStore.activeArchiveId) {
    imageStore.selectArchive(target.arcId)
    expandedArchives.value.add(target.arcId)
  }
  openImage(target)
}

/** 路由切换图像时重置多选，避免跨档案或跨页面残留 */
watch(
  () => String(route.params.id),
  (id, previousId) => {
    if (!id || id === previousId) return
    selectedImageIds.value = [id]
    selectionAnchorId.value = id
  }
)

/** 当前档案切换时，自动展开该档案 */
watch(
  () => imageStore.activeArchiveId,
  (arcId) => {
    if (arcId) expandedArchives.value.add(arcId)
  },
  { immediate: true }
)

const persistState = async (
  target: EditableImage,
  dataUrl: string,
  rotation: number,
  label: string
): Promise<boolean> => {
  const arcId = target.arcId || imageStore.activeArchiveId
  const keepIndex = target.historyIndex

  // 撤销后产生新操作：丢弃该版本之后的历史记录与临时文件
  if (target.history.length > keepIndex + 1) {
    const truncated = await window.api.truncateArcImageHistory({
      imageId: target.id,
      seqNo: keepIndex
    })
    const discarded = truncated.discarded ?? []
    if (discarded.length) {
      await window.api.deleteTempImages({ paths: discarded.map((item) => item.tempRelPath) })
    }
    imageStore.truncateHistory(target.id, keepIndex)
  }

  let seq = keepIndex + 1

  if (target.history.length === 0) {
    const base = await window.api.saveTempImage({
      arcId,
      imageId: target.id,
      seqNo: 0,
      dataUrl: target.dataUrl
    })

    if (!base.ok || !base.relPath) return false

    const baseRow = await window.api.createArcImageHistory({
      imageId: target.id,
      seqNo: 0,
      tempRelPath: base.relPath,
      rotation: target.rotation,
      actionLabel: '原始图片'
    })

    if (!baseRow.ok || !baseRow.item) return false

    imageStore.commitHistory(target.id, {
      historyId: baseRow.item.historyId,
      tempPath: base.relPath,
      rotation: target.rotation,
      label: '原始图片'
    })
    imageStore.update(target.id, { currentSize: base.size })

    seq = 1
  }

  const saved = await window.api.saveTempImage({
    arcId,
    imageId: target.id,
    seqNo: seq,
    dataUrl
  })
  if (!saved.ok || !saved.relPath) return false

  const created = await window.api.createArcImageHistory({
    imageId: target.id,
    seqNo: seq,
    tempRelPath: saved.relPath,
    rotation,
    actionLabel: label
  })
  if (!created.ok || !created.item) return false

  await window.api.updateArcImage({
    imageId: target.id,
    currentHistoryId: created.item.historyId,
    rotation
  })

  imageStore.commitHistory(target.id, {
    historyId: created.item.historyId,
    tempPath: saved.relPath,
    rotation,
    label
  })
  imageStore.update(target.id, { dataUrl, currentSize: saved.size })

  return true
}

const restoreState = async (index: number): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  const entry = target.history[index]
  if (!entry) return

  if (picking.value) cancelPick()

  processing.value = true
  try {
    const read = await window.api.readTempImage({ path: entry.tempPath })

    if (!read.ok || !read.dataUrl) {
      flashNotice(read.message || '读取临时文件失败，无法恢复该步骤')
      return
    }

    await window.api.updateArcImage({
      imageId: target.id,
      currentHistoryId: entry.historyId,
      rotation: entry.rotation
    })

    // 从临时文件 stat 真实大小（这条历史版本保存时可能还没返回 size）
    let currentSize: number | undefined
    try {
      const stat = (await window.api.batchStatTempImages({ paths: [entry.tempPath] })) as Record<
        string,
        number
      >
      currentSize = stat[entry.tempPath]
    } catch {
      /* 忽略 stat 失败 */
    }

    imageStore.update(target.id, {
      dataUrl: read.dataUrl,
      rotation: entry.rotation,
      tempPath: entry.tempPath,
      currentSize
    })
    imageStore.moveHistory(target.id, index)

    flashNotice(index === 0 ? '已恢复到原始图片' : `已恢复到：${entry.label}`)
  } catch (error) {
    console.error(error)
    flashNotice('恢复失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const undo = (): void => {
  const target = image.value
  if (!target || undoDisabled.value) return
  void restoreState(target.historyIndex - 1)
}

const redo = (): void => {
  const target = image.value
  if (!target || redoDisabled.value) return
  void restoreState(target.historyIndex + 1)
}

const rotate = async (angle: RotationAngle): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  processing.value = true
  try {
    const rotatedDataUrl = await rotateImage(target.dataUrl, angle, batchBgColor.value)
    const rotation = (target.rotation + angle + 360) % 360
    const done = await persistState(
      target,
      rotatedDataUrl,
      rotation,
      angle > 0 ? '右旋 90°' : '左旋 90°'
    )

    flashNotice(
      done
        ? `已${angle > 0 ? '右' : '左'}旋 90°，结果已保存到临时文件夹`
        : '写入临时文件夹失败，旋转结果未生效'
    )
  } catch (error) {
    console.error(error)
    flashNotice('旋转失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const flip = async (direction: FlipDirection): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  processing.value = true
  try {
    const flippedDataUrl = await flipImage(target.dataUrl, direction, batchBgColor.value)
    const label = direction === 'horizontal' ? '水平翻转' : '垂直翻转'
    const done = await persistState(target, flippedDataUrl, target.rotation, label)

    flashNotice(done ? `已${label}，结果已保存到临时文件夹` : '写入临时文件夹失败，翻转结果未生效')
  } catch (error) {
    console.error(error)
    flashNotice('翻转失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const applyColorEffect = async (mode: 'grayscale' | 'vintage' | 'sharpen'): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  processing.value = true
  try {
    const dataUrl =
      mode === 'grayscale'
        ? await grayscaleImage(target.dataUrl)
        : mode === 'vintage'
          ? await vintageImage(target.dataUrl)
          : await sharpenImage(target.dataUrl)
    const label = mode === 'grayscale' ? '灰度' : mode === 'vintage' ? '复古' : '锐化'
    const done = await persistState(target, dataUrl, target.rotation, label)

    flashNotice(done ? `已应用${label}效果，结果已保存到临时文件夹` : '写入临时文件夹失败，效果未生效')
  } catch (error) {
    console.error(error)
    flashNotice('效果处理失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const applyBorderClean = async (): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  processing.value = true
  try {
    const result = await window.api.cleanImageBorder({
      dataUrl: target.dataUrl,
      bgColor: batchBgColor.value
    })
    if (!result.ok || !result.dataUrl) {
      flashNotice(result.message || '去黑边失败，请稍后重试')
      return
    }

    const done = await persistState(target, result.dataUrl, target.rotation, '去黑边')
    flashNotice(done ? '已去除黑边，结果已保存到临时文件夹' : '写入临时文件夹失败，结果未生效')
  } catch (error) {
    console.error(error)
    flashNotice('去黑边失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

// 对候选方向图做 OCR 打分，用于判断 ±90° 中哪个方向才是正立
const scoreOrientation = createOcrOrientationScorer()

const autoDeskew = async (): Promise<void> => {
  const target = image.value
  if (!target || processing.value) return

  processing.value = true
  try {
    const result = await deskewImage(target.dataUrl, {
      scoreUpright: scoreOrientation,
      bgColor: batchBgColor.value
    })

    if (!result.changed) {
      flashNotice(`检测到倾斜角 ${Math.abs(result.angle).toFixed(2)}°，未超过 0.5°，无需校正`)
      return
    }

    const parts: string[] = []
    if (result.quarterTurn) {
      parts.push(
        `自动${result.quarterTurn > 0 ? '顺' : '逆'}时针转正 ${Math.abs(result.quarterTurn)}°`
      )
    }
    if (Math.abs(result.angle) >= 0.5) {
      parts.push(`校正倾斜 ${Math.abs(result.angle).toFixed(2)}°`)
    }

    const summary = parts.join('，')
    const rotation = Number(
      ((target.rotation + result.quarterTurn + result.angle + 360) % 360).toFixed(1)
    )
    const done = await persistState(target, result.dataUrl, rotation, summary)

    flashNotice(
      done ? `已${summary}，结果已保存到临时文件夹` : '写入临时文件夹失败，校正结果未生效'
    )
  } catch (error) {
    console.error(error)
    flashNotice('自动校正失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const applySelection = async (mode: 'remove' | 'keep'): Promise<void> => {
  const target = image.value
  const current = selection.value

  if (!target || processing.value) return

  if (!current || !hasSelection.value) {
    flashNotice('请先在图片上按住鼠标拖拉，选择一个区域')
    return
  }

  processing.value = true
  try {
    const result = await maskRegion(target.dataUrl, current, mode, batchBgColor.value)

    if (!result.changed) {
      flashNotice('所选区域已经是底色，无需处理')
      return
    }

    const label = mode === 'remove' ? '去除选区' : '保留选区'
    const done = await persistState(target, result.dataUrl, target.rotation, label)

    if (!done) {
      flashNotice('写入临时文件夹失败，操作未生效')
      return
    }

    clearSelection()
    flashNotice(
      mode === 'remove'
        ? `已将所选区域清空为底色（${result.changed} 个像素）`
        : `已仅保留所选区域，其余 ${result.changed} 个像素清空为底色`
    )
  } catch (error) {
    console.error(error)
    flashNotice('区域处理失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const applyCenterSelection = async (): Promise<void> => {
  const target = image.value
  const current = selection.value

  if (!target || processing.value) return

  if (!current || !hasSelection.value) {
    flashNotice('请先在图片上按住鼠标拖拉，选择一个区域')
    return
  }

  processing.value = true
  try {
    const result = await centerRegion(target.dataUrl, current, batchBgColor.value)

    if (!result.changed) {
      flashNotice('所选区域已经位于图片中央，无需处理')
      return
    }

    const done = await persistState(target, result.dataUrl, target.rotation, '保留并居中')

    if (!done) {
      flashNotice('写入临时文件夹失败，操作未生效')
      return
    }

    clearSelection()
    const moves = [
      result.offsetX
        ? `水平${result.offsetX > 0 ? '右' : '左'}移 ${Math.abs(result.offsetX)} 像素`
        : '',
      result.offsetY
        ? `垂直${result.offsetY > 0 ? '下' : '上'}移 ${Math.abs(result.offsetY)} 像素`
        : ''
    ].filter(Boolean)

    flashNotice(
      `已将所选区域移到图片中央${moves.length ? `（${moves.join('、')}）` : ''}，区域外已置为底色`
    )
  } catch (error) {
    console.error(error)
    flashNotice('区域处理失败，请稍后重试')
  } finally {
    processing.value = false
  }
}

const isActionDisabled = (key: string): boolean => {
  if (processing.value) return true

  // 页码按钮始终可用，便于随时退出页码模式
  if (key === 'page-number') return false

  if (manualMode.value && key !== 'manual-correct') return true

  if (key === 'discard' || key === 'keep' || key === 'keep-center') {
    return picking.value || !hasSelection.value
  }

  return picking.value && key !== 'remove-color'
}

const actionDesc = (action: EditAction): string => {
  if (action.key === 'manual-correct') {
    return manualMode.value ? '在图片上按住左键拖出直线，松开即校正' : action.desc
  }

  if (action.key === 'page-number') {
    return pageNumberMode.value ? '在图片上点击或拖拽调整页码位置' : action.desc
  }

  if (action.key !== 'discard' && action.key !== 'keep' && action.key !== 'keep-center') {
    return action.desc
  }
  return hasSelection.value
    ? `${action.desc}（已选 ${selectionSize.value} 像素）`
    : '请先在图片上拖拉选择区域'
}

const handleAction = (action: EditAction): void => {
  if (action.key !== 'page-number' && pageNumberMode.value) cancelPageNumber()

  if (action.key === 'page-number') {
    openPageNumber()
    return
  }

  if (action.key === 'rotate-left') {
    void rotate(-90)
    return
  }

  if (action.key === 'rotate-right') {
    void rotate(90)
    return
  }

  if (action.key === 'flip-horizontal') {
    void flip('horizontal')
    return
  }

  if (action.key === 'flip-vertical') {
    void flip('vertical')
    return
  }

  if (action.key === 'grayscale') {
    void applyColorEffect('grayscale')
    return
  }

  if (action.key === 'vintage') {
    void applyColorEffect('vintage')
    return
  }

  if (action.key === 'sharpen') {
    void applyColorEffect('sharpen')
    return
  }

  if (action.key === 'auto-correct') {
    void autoDeskew()
    return
  }

  if (action.key === 'manual-correct') {
    toggleManual()
    return
  }

  if (action.key === 'remove-color') {
    void startPick()
    return
  }

  if (action.key === 'clean-border') {
    void applyBorderClean()
    return
  }

  if (action.key === 'discard') {
    void applySelection('remove')
    return
  }

  if (action.key === 'keep') {
    void applySelection('keep')
    return
  }

  if (action.key === 'keep-center') {
    void applyCenterSelection()
    return
  }

  messageTitle.value = action.label
  messageText.value = `「${action.label}」功能尚未实现，此处仅弹出提示框。`
  messageVisible.value = true
}
</script>

<template>
  <div>
    <div class="page-header">
      <div class="header-left">
        <div class="nav-btn-group">
          <button class="btn btn-sm" type="button" @click="goBack">← 返回列表</button>
          <button
            class="btn btn-sm"
            type="button"
            :disabled="prevArchiveDisabled"
            :title="prevArchiveHint"
            @click="goPrevArchive"
          >
            ← 上一档案
          </button>
          <button
            class="btn btn-sm"
            type="button"
            :disabled="nextArchiveDisabled"
            :title="nextArchiveHint"
            @click="goNextArchive"
          >
            下一档案 →
          </button>
        </div>
        <div>
          <h2 class="page-title">{{ batCode }} / {{ imageStore.activeArchive?.name || '无档案'}} / {{ image ? image.name : '图片编辑' }}</h2>
          <!-- <p class="page-description">调整图片方向与倾斜角度，确认后保留或去除。</p> -->
        </div>
      </div>
    </div>

    <div v-if="image" class="editor">
      <section class="card canvas-card">
        <div class="card-header">
          <div class="header-meta">
            <h3 class="card-title">图片预览</h3>
            <span v-if="positionText" class="card-subtitle">{{ positionText }}</span>
            <span v-if="notice" class="tag tag-success">{{ notice }}</span>
          </div>
          <span class="tag tag-neutral">{{ image.ext.toUpperCase() }}</span>
        </div>

        <div class="action-bar" :class="{ 'is-busy': processing }">
          <div class="action-group">
            <button
              v-for="action in actions"
              :key="action.key"
              class="action-btn"
              :class="[
                action.variant,
                {
                  'is-active':
                    (picking && action.key === 'remove-color') ||
                    (manualMode && action.key === 'manual-correct') ||
                    (pageNumberMode && action.key === 'page-number')
                }
              ]"
              type="button"
              :aria-label="action.label"
              :disabled="isActionDisabled(action.key)"
              @click="handleAction(action)"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="d in action.icon" :key="d" :d="d" />
              </svg>
              <span class="action-tip">
                <strong>{{ action.label }}</strong>
                <em>{{ actionDesc(action) }}</em>
                <span v-if="hotkeyTip(action.key)" class="action-tip-key">
                  {{ hotkeyTip(action.key) }}
                </span>
              </span>
            </button>
          </div>

          <div class="action-group history-group">
            <button
              class="action-btn"
              type="button"
              aria-label="恢复"
              :disabled="undoDisabled"
              @click="undo"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M9 14 4 9l5-5" />
                <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
              </svg>
              <span class="action-tip">
                <strong>恢复</strong>
                <em>{{ undoHint }}</em>
              </span>
            </button>
            <button
              class="action-btn"
              type="button"
              aria-label="重做"
              :disabled="redoDisabled"
              @click="redo"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M15 14l5-5-5-5" />
                <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 5.5H13" />
              </svg>
              <span class="action-tip">
                <strong>重做</strong>
                <em>{{ redoHint }}</em>
              </span>
            </button>
          </div>
        </div>

        <div class="canvas">
          <aside class="batch-tree-panel">
            <!-- <div class="batch-tree-title">批次内容</div> -->
            <ul class="batch-tree-list">
              <li
                v-for="arc in imageStore.archives"
                :key="arc.id"
                class="batch-tree-arc"
                :class="{ 'is-active': imageStore.activeArchiveId === arc.id }"
              >
                <button class="batch-tree-arc-head" type="button" @click="toggleArchiveExpand(arc.id)">
                  <span class="batch-tree-expand">{{ isArchiveExpanded(arc.id) ? '▾' : '▸' }}</span>
                  <span class="batch-tree-arc-name">{{ arc.name }}</span>
                  <span class="batch-tree-arc-count">({{ imageStore.countOf(arc.id) }})</span>
                </button>
                <ul v-if="isArchiveExpanded(arc.id)" class="batch-tree-imgs">
                  <li
                    v-for="(img, idx) in imageStore.imagesOf(arc.id)"
                    :key="img.id"
                    class="batch-tree-img"
                    :class="{
                      'is-active': image?.id === img.id,
                      'is-selected': isTreeImageSelected(img.id)
                    }"
                    :title="`${img.name}\nCtrl+点击多选，Shift+点击连续选择`"
                    @click="handleTreeImageClick(img, $event)"
                  >
                    <span class="batch-tree-img-index">{{ idx + 1 }}</span>
                    <span class="batch-tree-img-name" :title="img.name">{{ img.name }}</span>
                  </li>
                  <li v-if="!imageStore.imagesOf(arc.id).length" class="batch-tree-empty">暂无图片</li>
                </ul>
              </li>
              <li v-if="!imageStore.archives.length" class="batch-tree-empty">当前批次还没有档案</li>
            </ul>
          </aside>

          <div
            ref="stageRef"
            class="canvas-stage"
            :class="{ picking, manual: manualMode, 'page-numbering': pageNumberMode }"
            @wheel="handleWheel"
          >
            <div class="zoom-control" :class="{ 'is-dragging': zoomDragging }">
              <span class="zoom-value">{{ zoom }}%</span>
            <div
              ref="zoomTrackRef"
              class="zoom-track"
              role="slider"
              tabindex="0"
              aria-label="图片缩放比例"
              aria-orientation="vertical"
              :aria-valuemin="MIN_ZOOM"
              :aria-valuemax="MAX_ZOOM"
              :aria-valuenow="zoom"
              title="拖动或按方向键调整缩放（Ctrl + 滚轮也可缩放）"
              @mousedown="startZoomDrag"
              @dblclick="setZoom(ZOOM_FIT)"
              @keydown="handleZoomKeydown"
            >
              <span class="zoom-fill" :style="{ height: `${zoomRatio * 100}%` }"></span>
              <span class="zoom-mark" :style="{ bottom: `${fitRatio * 100}%` }"></span>
              <span class="zoom-handle" :style="{ bottom: `${zoomRatio * 100}%` }"></span>
            </div>
            <button class="zoom-btn" type="button" title="放大 10%" @click="stepZoom(ZOOM_STEP)">
              +
            </button>
            <button class="zoom-btn" type="button" title="缩小 10%" @click="stepZoom(-ZOOM_STEP)">
              −
            </button>
          </div>

            <div class="stage-viewport">
              <div ref="frameRef" class="stage-frame" :style="frameStyle" @mousedown="startSelect">
                <img
                  ref="imgRef"
                  :src="image.dataUrl"
                  :alt="image.name"
                  draggable="false"
                  @load="syncResolution"
                  @mousemove="handleCanvasMove"
                  @mouseleave="handleCanvasLeave"
                  @click="handleCanvasClick"
                />

                <svg
                  v-if="manualMode && lineStyle"
                  class="line-overlay"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  <line
                    class="manual-line"
                    :x1="lineStyle.x1"
                    :y1="lineStyle.y1"
                    :x2="lineStyle.x2"
                    :y2="lineStyle.y2"
                    vector-effect="non-scaling-stroke"
                  />
                </svg>

                <div
                  v-if="selectionStyle"
                  class="selection-box"
                  :class="{ 'is-ocr': !!ocrFieldId }"
                  :style="selectionStyle"
                >
                  <span v-if="dragging" class="selection-size">{{ selectionSize }}</span>
                </div>

                <div
                  v-if="pageNumberMode && pageNumberPreviewStyle"
                  class="page-number-preview"
                  :style="pageNumberPreviewStyle"
                >
                  {{ pageNumberPreviewText }}
                </div>

                <div
                  v-if="pageNumberMode && pageNumberAnchor"
                  class="page-number-anchor"
                  :style="{
                    left: `${pageNumberAnchor.x * 100}%`,
                    top: `${pageNumberAnchor.y * 100}%`
                  }"
                ></div>
              </div>
            </div>

            <div v-if="manualMode" class="pick-hint manual-hint">
              <span class="pick-text">
                {{
                  lineDrawing
                    ? `直线倾斜角 ${lineAngleText}，松开鼠标即按此角度校正`
                    : '按住鼠标左键在图片上拖出一条直线，用于测量倾斜角'
                }}
              </span>
              <button class="btn btn-sm" type="button" @click="cancelManual">取消</button>
            </div>

            <div v-if="picking" class="pick-hint">
              <span class="pick-dot" :style="{ backgroundColor: hoverRgb || 'transparent' }"></span>
              <span class="pick-text">
                {{
                  hoverColor ? '点击即将该颜色替换为底色' : '在图片上移动鼠标，选中要置为底色的颜色'
                }}
              </span>
              <button class="btn btn-sm" type="button" @click="cancelPick">取消</button>
            </div>

            <div
              v-if="picking && hoverColor"
              class="color-picker"
              :style="{ left: `${pickerPos.x}px`, top: `${pickerPos.y}px` }"
            >
              <span class="color-swatch" :style="{ backgroundColor: hoverRgb }"></span>
              <div class="color-values">
                <strong>{{ hoverHex }}</strong>
                <em>{{ hoverRgb }}</em>
              </div>
            </div>

            <div v-if="pageNumberMode && pageNumberCardOpen" class="page-number-card">
              <div class="page-number-head">
                <strong>插入页码</strong>
                <button class="close-btn" type="button" @click="cancelPageNumber">×</button>
              </div>

              <p class="page-number-tip">在图片上点击或拖拽可调整页码位置</p>

              <div class="page-number-field">
                <span>范围</span>
                <div class="page-number-range">
                  <label class="page-number-range-option">
                    <input v-model="pageNumberRange" type="radio" value="current" />
                    <span>当前页</span>
                  </label>
                  <label
                    class="page-number-range-option"
                    :class="{ 'is-disabled': !hasMultiImageSelection }"
                    :title="hasMultiImageSelection ? `已选 ${selectedImages.length} 张` : '请先在左侧列表中多选图像'"
                  >
                    <input
                      v-model="pageNumberRange"
                      type="radio"
                      value="selected"
                      :disabled="!hasMultiImageSelection"
                    />
                    <span>选中页{{ hasMultiImageSelection ? `（${selectedImages.length}）` : '' }}</span>
                  </label>
                  <label
                    class="page-number-range-option"
                    :class="{ 'is-disabled': hasMultiImageSelection }"
                    :title="hasMultiImageSelection ? '存在多选时不可用，请使用“选中页”或“当前页”' : '从当前页到本档案最后一页'"
                  >
                    <input
                      v-model="pageNumberRange"
                      type="radio"
                      value="to-last"
                      :disabled="hasMultiImageSelection"
                    />
                    <span>当前页至末页</span>
                  </label>
                </div>
              </div>

              <label class="page-number-field">
                <span>页码内容</span>
                <input
                  v-model="pageNumberSettings.text"
                  class="input"
                  type="text"
                  maxlength="64"
                  placeholder="请输入页码"
                />
              </label>

              <div class="page-number-field">
                <span>字体</span>
                <div class="font-select">
                  <button
                    class="font-trigger"
                    type="button"
                    :style="{ fontFamily: fontFamilyCss(currentFont?.family ?? '') }"
                    :disabled="fontsLoading"
                    @click="toggleFontList"
                  >
                    <span class="font-trigger-name">
                      {{
                        fontsLoading
                          ? '正在读取系统字体…'
                          : currentFont
                            ? currentFont.displayName
                            : '请选择字体'
                      }}
                    </span>
                    <em class="font-trigger-arrow">{{ fontListOpen ? '▲' : '▼' }}</em>
                  </button>

                  <div v-if="fontListOpen" class="font-panel">
                    <input
                      v-model="fontKeyword"
                      class="input font-search"
                      type="search"
                      placeholder="搜索字体名称"
                    />
                    <div v-if="fontsLoading" class="font-empty">正在读取系统字体…</div>
                    <div v-else-if="!filteredFonts.length" class="font-empty">未找到匹配字体</div>
                    <div v-else class="font-list">
                      <button
                        v-for="font in filteredFonts"
                        :key="font.id"
                        class="font-option"
                        :class="{ 'is-selected': font.id === pageNumberSettings.family }"
                        type="button"
                        :style="{ fontFamily: fontFamilyCss(font.family) }"
                        @click="selectFont(font)"
                      >
                        <span class="font-option-name">{{ font.displayName }}</span>
                        <span class="font-option-flags">
                          <em v-if="font.cjk">中</em>
                          <em v-if="font.hasBold">粗</em>
                          <em v-if="font.hasItalic">斜</em>
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <label class="page-number-field">
                <span>字号（像素）</span>
                <div class="size-control">
                  <input
                    v-model.number="pageNumberSettings.sizePx"
                    class="input size-input"
                    type="number"
                    :min="PAGE_NUMBER_MIN_SIZE"
                    :max="PAGE_NUMBER_MAX_SIZE"
                  />
                  <input
                    v-model.number="pageNumberSettings.sizePx"
                    class="size-range"
                    type="range"
                    :min="PAGE_NUMBER_MIN_SIZE"
                    :max="PAGE_NUMBER_MAX_SIZE"
                  />
                </div>
              </label>

              <label class="page-number-field">
                <span>颜色</span>
                <div class="color-control">
                  <input v-model="pageNumberSettings.color" class="color-input" type="color" />
                  <span class="color-hex">{{ pageNumberSettings.color.toUpperCase() }}</span>
                </div>
              </label>

              <div class="page-number-field">
                <span>方向</span>
                <div class="segment">
                  <button
                    class="segment-btn"
                    :class="{ 'is-active': pageNumberSettings.direction === 'horizontal' }"
                    type="button"
                    @click="setPageNumberDirection('horizontal')"
                  >
                    水平
                  </button>
                  <button
                    class="segment-btn"
                    :class="{ 'is-active': pageNumberSettings.direction === 'vertical' }"
                    type="button"
                    @click="setPageNumberDirection('vertical')"
                  >
                    垂直（自上而下）
                  </button>
                </div>
              </div>

              <div class="page-number-field">
                <span>字形</span>
                <div class="segment">
                  <button
                    class="segment-btn"
                    :class="{ 'is-active': pageNumberSettings.bold }"
                    type="button"
                    :disabled="!currentFont?.hasBold"
                    :title="currentFont?.hasBold ? '使用字体自带的粗体字形' : '该字体没有粗体字形'"
                    @click="toggleBold"
                  >
                    粗体
                  </button>
                  <button
                    class="segment-btn"
                    :class="{ 'is-active': pageNumberSettings.italic }"
                    type="button"
                    :disabled="!currentFont?.hasItalic"
                    :title="currentFont?.hasItalic ? '使用字体自带的斜体字形' : '该字体没有斜体字形'"
                    @click="toggleItalic"
                  >
                    斜体
                  </button>
                </div>
              </div>

              <div class="page-number-actions">
                <button class="btn btn-sm" type="button" @click="cancelPageNumber">取消</button>
                <button
                  class="btn btn-sm btn-primary"
                  type="button"
                  :disabled="processing || fontsLoading || !pageNumberSettings.family"
                  @click="applyPageNumber"
                >
                  {{ processing ? '生成中…' : '确认插入' }}
                </button>
              </div>
            </div>
          </div>

          <div class="stage-nav">
            <button
              class="nav-arrow"
              type="button"
              title="前一图片（← / ↑）"
              :disabled="!prevImage"
              @click="goPrev"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              >
                <path d="M15 5 8 12l7 7" />
              </svg>
              <!-- <span class="arrow-label">前一图片</span> -->
            </button>

            <button
              class="nav-arrow"
              type="button"
              title="后一图片（→ / ↓）"
              :disabled="!nextImage"
              @click="goNext"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              >
                <path d="M9 5l7 7-7 7" />
              </svg>
              <!-- <span class="arrow-label">后一图片</span> -->
            </button>
          </div>
        </div>
      </section>

      <aside class="card side-panel">
        <div class="card-header" style="display: flex; align-items: center; justify-content: space-between;">
          <h3 class="card-title" style="margin: 0;">图片信息</h3>
          <button
            type="button"
            class="btn-icon"
            :title="imageInfoExpanded ? '收起图片信息' : '展开图片信息'"
            aria-label="折叠/展开图片信息"
            @click="imageInfoExpanded = !imageInfoExpanded"
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              :style="{ transition: 'transform 0.2s ease', transform: imageInfoExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>

        <div class="card-body">
          <ul class="meta-list" v-show="imageInfoExpanded">
            <li>
              <span>文件名</span>
              <strong :title="image.name">{{ image.name }}</strong>
            </li>
            <li>
              <span>格式</span>
              <strong>{{ image.ext.toUpperCase() }}</strong>
            </li>
            <li>
              <span>分辨率</span>
              <strong>{{ resolutionText || '读取中…' }}</strong>
            </li>
            <li>
              <span>原始大小</span>
              <strong>{{ formatSize(image.size) }}</strong>
            </li>
            <li>
              <span>当前大小</span>
              <strong>{{ currentImageSize ? formatSize(currentImageSize) : '读取中…' }}</strong>
            </li>
            <li>
              <span>位深度</span>
              <strong>{{ bitDepthText || '未知' }}</strong>
            </li>
            <li>
              <span>路径</span>
              <strong :title="image.path">{{ image.path }}</strong>
            </li>
            <li>
              <span>旋转角度</span>
              <strong>{{ image.rotation }}°</strong>
            </li>
            <li>
              <span>临时文件</span>
              <strong :title="image.tempPath || '尚未生成'">{{
                image.tempPath || '尚未生成'
              }}</strong>
            </li>
          </ul>

          <div class="archive-fields">
            <div class="archive-fields-head">
              <span class="archive-fields-title">档案字段</span>
              <button
                class="btn btn-sm btn-primary"
                type="button"
                :disabled="fieldsSaving || fieldsLoading || !fieldDefs.length"
                @click="saveArchiveFields"
              >
                {{ fieldsSaving ? '保存中…' : '保存' }}
              </button>
            </div>

            <p v-if="fieldsLoading" class="archive-fields-tip">加载中…</p>
            <p v-else-if="!fieldDefs.length" class="archive-fields-tip">该批次未定义档案字段</p>
            <div v-else class="archive-field-list">
              <label v-for="field in fieldDefs" :key="field.id" class="archive-field-item">
                <span class="archive-field-name">
                  {{ field.fieldName }}
                  <em v-if="field.isRequired === 1" class="archive-field-required">*</em>
                </span>
                <div class="archive-field-control">
                  <template v-if="editingFieldId === field.id">
                    <div class="archive-field-edit-wrap">
                      <textarea
                        v-model="editingFieldDraft"
                        class="input archive-field-textarea"
                        rows="4"
                        :placeholder="field.memo || '请输入'"
                        @keydown.ctrl.enter.prevent="confirmFieldEdit"
                      ></textarea>
                      <div class="archive-field-edit-actions">
                        <button class="archive-field-confirm" type="button" @click="confirmFieldEdit">
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l4 4 10-10" /></svg>
                          确认
                        </button>
                        <button class="archive-field-cancel" type="button" @click="cancelFieldEdit">
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12" /><path d="M18 6L6 18" /></svg>
                          取消
                        </button>
                      </div>
                    </div>
                  </template>
                  <template v-else>
                    <input
                      v-model="fieldValues[field.id]"
                      class="input archive-field-input"
                      type="text"
                      :title="fieldValues[field.id]"
                      :placeholder="field.memo || '请输入'"
                    />
                    <button
                      class="archive-field-btn"
                      type="button"
                      title="多行编辑"
                      aria-label="多行编辑"
                      @click="startFieldEdit(field.id)"
                    >
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                      </svg>
                    </button>
                    <button
                      class="archive-field-select"
                      :class="{ 'is-active': ocrFieldId === field.id }"
                      type="button"
                      :disabled="ocrRecognizing || processing"
                      :title="ocrFieldId === field.id ? '取消框选' : '框选文字填入字段'"
                      aria-label="框选"
                      @click.stop="toggleOcrField(field.id)"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.6"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <rect
                          x="3.5"
                          y="3.5"
                          width="17"
                          height="17"
                          rx="2"
                          stroke-dasharray="3 3"
                        ></rect>
                      </svg>
                    </button>
                  </template>
                </div>
              </label>
            </div>

            <p v-if="fieldsMessage" class="archive-fields-tip">{{ fieldsMessage }}</p>
          </div>
        </div>
      </aside>
    </div>

    <section v-else class="card">
      <p class="empty-state">未找到该图片，可能已被移除。</p>
      <div class="empty-actions">
        <button class="btn btn-primary" type="button" @click="goBack">返回列表</button>
      </div>
    </section>

    <div v-if="messageVisible" class="message-mask" @click.self="messageVisible = false">
      <div class="message-box">
        <div class="message-head">
          <h3 class="card-title">{{ messageTitle }}</h3>
          <button class="close-btn" type="button" @click="messageVisible = false">×</button>
        </div>
        <div class="message-body">{{ messageText }}</div>
        <div class="message-foot">
          <button class="btn btn-primary" type="button" @click="messageVisible = false">
            知道了
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.header-left {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.header-left .btn {
  flex-shrink: 0;
  margin-top: 2px;
}

.nav-btn-group {
  display: inline-flex;
  flex-shrink: 0;
  margin-top: 2px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
  overflow: hidden;
}

.nav-btn-group .btn {
  margin-top: 0;
  border: none;
  border-radius: 0;
  border-right: 1px solid var(--color-border-strong);
}

.nav-btn-group .btn:last-child {
  border-right: none;
}

.nav-btn-group .btn:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
}

.canvas-card {
  display: flex;
  flex-direction: column;
}

.header-meta {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.canvas {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  grid-template-rows: auto auto;
  align-items: start;
  gap: 12px;
  min-height: 460px;
  padding: 16px;
  background-color: var(--color-surface-soft);
}

.stage-nav {
  grid-column: 2;
  grid-row: 2;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
}

.batch-tree-panel {
  grid-column: 1;
  grid-row: 1 / 3;
  display: flex;
  flex-direction: column;
  max-height: 62vh;
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}

.batch-tree-title {
  padding: 14px 16px;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text-1);
  border-bottom: 1px solid var(--color-border);
  background-color: var(--color-surface);
}

.batch-tree-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
  list-style: none;
  margin: 0;
}

.batch-tree-arc {
  border-bottom: 1px solid var(--color-border);
}

.batch-tree-arc:last-child {
  border-bottom: none;
}

.batch-tree-arc.is-active > .batch-tree-arc-head {
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.batch-tree-arc-head {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 9px 12px;
  border: none;
  background: none;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-1);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.18s ease;
}

.batch-tree-arc-head:hover {
  background-color: var(--color-surface-soft);
}

.batch-tree-expand {
  width: 14px;
  font-size: 10px;
  color: var(--color-text-3);
  flex-shrink: 0;
}

.batch-tree-arc-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-tree-arc-count {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 500;
  color: var(--color-text-2);
  background-color: var(--color-surface-soft);
  flex-shrink: 0;
}

.batch-tree-arc.is-active > .batch-tree-arc-head .batch-tree-arc-count {
  background-color: rgba(37, 99, 235, 0.12);
  color: var(--color-primary);
}

.batch-tree-imgs {
  list-style: none;
  margin: 0;
  padding: 2px 0 6px;
  background-color: var(--color-surface-soft);
}

.batch-tree-img {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px 6px 30px;
  font-size: 12.5px;
  color: var(--color-text-1);
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.18s ease;
}

.batch-tree-img:hover {
  background-color: var(--color-border);
}

.batch-tree-img.is-selected:not(.is-active) {
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.batch-tree-img.is-active {
  background-color: var(--color-primary);
  color: #fff;
}

.batch-tree-img-index {
  width: 18px;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-3);
  text-align: center;
  flex-shrink: 0;
  background-color: var(--color-surface);
  border-radius: var(--radius-sm);
  padding: 1px 0;
}

.batch-tree-img.is-active .batch-tree-img-index {
  background-color: rgba(255, 255, 255, 0.22);
  color: #fff;
}

.batch-tree-img-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-tree-empty {
  padding: 14px 16px;
  font-size: 12.5px;
  color: var(--color-text-3);
  text-align: center;
}

.batch-tree-imgs .batch-tree-empty {
  padding-left: 30px;
  text-align: left;
}

.canvas-stage {
  position: relative;
  display: flex;
  align-items: stretch;
  justify-content: center;
  grid-column: 2;
  grid-row: 1;
  flex: 1;
  min-width: 0;
  min-height: 428px;
  padding: 20px;
  border-radius: var(--radius-sm);
  background-image:
    linear-gradient(45deg, #eef1f5 25%, transparent 25%),
    linear-gradient(-45deg, #eef1f5 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #eef1f5 75%),
    linear-gradient(-45deg, transparent 75%, #eef1f5 75%);
  background-size: 18px 18px;
  background-position:
    0 0,
    0 9px,
    9px -9px,
    -9px 0;
}

.stage-viewport {
  display: flex;
  flex: 1;
  min-width: 0;
  height: 62vh;
  overflow: auto;
}

.stage-frame {
  position: relative;
  display: flex;
  flex: none;
  margin: auto;
  line-height: 0;
  cursor: crosshair;
  user-select: none;
}

.zoom-control {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 8px 6px;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  background-color: var(--color-surface);
  box-shadow: 0 4px 14px rgba(15, 35, 66, 0.12);
  user-select: none;
}

.zoom-value {
  min-width: 42px;
  padding: 1px 0;
  border-radius: 999px;
  background-color: var(--color-surface-soft);
  color: var(--color-text-strong);
  font-size: 11px;
  font-weight: 600;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.zoom-track {
  position: relative;
  width: 4px;
  height: 140px;
  border-radius: 999px;
  background-color: #e2e8f0;
  cursor: pointer;
  outline: none;
}

.zoom-track:focus-visible {
  box-shadow: 0 0 0 2px var(--color-primary-soft);
}

.zoom-fill {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 100%;
  border-radius: 999px;
  background-color: var(--color-primary);
  pointer-events: none;
}

.zoom-mark {
  position: absolute;
  left: 50%;
  width: 14px;
  height: 0;
  border-top: 1px dashed #94a3b8;
  transform: translate(-50%, 50%);
  pointer-events: none;
}

.zoom-handle {
  position: absolute;
  left: 50%;
  width: 12px;
  height: 12px;
  border: 2px solid var(--color-primary);
  border-radius: 50%;
  background-color: #fff;
  transform: translate(-50%, 50%);
  transition: transform 0.12s ease;
  pointer-events: none;
}

.zoom-control.is-dragging .zoom-handle {
  transform: translate(-50%, 50%) scale(1.15);
}

.zoom-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: 50%;
  background-color: #fff;
  color: var(--color-text-strong);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.zoom-btn:hover {
  background-color: var(--color-primary);
  border-color: var(--color-primary);
  color: #fff;
}

.canvas-stage img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  background-color: #fff;
  box-shadow: 0 8px 24px -12px rgba(15, 23, 42, 0.3);
  -webkit-user-drag: none;
}

.canvas-stage.picking img {
  cursor: crosshair;
  outline: 2px dashed var(--color-primary);
  outline-offset: 2px;
}

.canvas-stage.manual img {
  cursor: crosshair;
}

.line-overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.manual-line {
  stroke: #facc15;
  stroke-width: 2.5;
  stroke-linecap: round;
  paint-order: stroke;
}

.selection-box {
  position: absolute;
  border: 1px dashed var(--color-primary);
  background-color: rgba(37, 99, 235, 0.14);
  pointer-events: none;
}

/* 字段框选取字模式：使用橙色标记以便与普通选区区分 */
.selection-box.is-ocr {
  border: 2px dashed #f59e0b;
  background-color: rgba(245, 158, 11, 0.18);
  box-shadow: 0 0 0 1px rgba(245, 158, 11, 0.35);
}

.selection-box.is-ocr .selection-size {
  background-color: rgba(180, 83, 9, 0.9);
}

.selection-size {
  position: absolute;
  top: 4px;
  left: 4px;
  padding: 2px 6px;
  border-radius: 4px;
  background-color: rgba(15, 23, 42, 0.82);
  color: #fff;
  font-size: 11px;
  line-height: 1.5;
  white-space: nowrap;
}

.pick-hint {
  position: absolute;
  top: 10px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100% - 24px);
  padding: 6px 8px 6px 12px;
  border: 1px solid var(--color-primary);
  border-radius: 18px;
  background-color: rgba(255, 255, 255, 0.96);
  box-shadow: 0 6px 18px -10px rgba(15, 23, 42, 0.4);
  font-size: 12px;
  color: var(--color-text-2);
  transform: translateX(-50%);
  white-space: nowrap;
}

.pick-dot {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  border: 1px solid var(--color-border-strong);
  border-radius: 50%;
  background-image: none;
}

.pick-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.pick-hint .btn {
  flex-shrink: 0;
  height: 22px;
  padding: 0 10px;
  font-size: 12px;
}

.manual-hint {
  border-color: #facc15;
  white-space: normal;
}

.manual-hint .pick-text {
  text-overflow: clip;
  white-space: normal;
}

.color-picker {
  position: absolute;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 136px;
  padding: 6px 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: rgba(255, 255, 255, 0.97);
  box-shadow: 0 8px 20px -8px rgba(15, 23, 42, 0.45);
  pointer-events: none;
}

.color-swatch {
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border: 1px solid var(--color-border-strong);
  border-radius: 4px;
}

.color-values {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.color-values strong {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-1);
  font-variant-numeric: tabular-nums;
}

.color-values em {
  overflow: hidden;
  font-size: 11px;
  font-style: normal;
  color: var(--color-text-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 页码预览：位置与字号随图片缩放比例换算，仅用于显示，不参与最终合成 */
.page-number-preview {
  position: absolute;
  z-index: 10;
  line-height: 1.1;
  white-space: pre;
  pointer-events: none;
  transform-origin: center center;
}

.page-number-anchor {
  position: absolute;
  z-index: 12;
  width: 14px;
  height: 14px;
  margin: -7px 0 0 -7px;
  border: 1px solid rgba(37, 99, 235, 0.9);
  border-radius: 50%;
  background-color: rgba(37, 99, 235, 0.18);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
  pointer-events: none;
}

.page-number-card {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 288px;
  max-height: calc(100% - 24px);
  padding: 12px;
  overflow-y: auto;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  box-shadow: 0 16px 36px -18px rgba(15, 23, 42, 0.5);
  font-size: 12px;
  color: var(--color-text-2);
}

.page-number-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--color-text-1);
  font-size: 13px;
}

.page-number-tip {
  margin: 0;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 11px;
  line-height: 1.5;
}

.page-number-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.page-number-field > span {
  color: var(--color-text-2);
  font-size: 11px;
}

.page-number-range {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.page-number-range-option {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
  color: var(--color-text-1);
  font-size: 12px;
  cursor: pointer;
}

.page-number-range-option:has(input:checked) {
  border-color: var(--color-primary);
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.page-number-range-option input {
  accent-color: var(--color-primary);
}

.page-number-range-option.is-disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.page-number-range-option.is-disabled input {
  cursor: not-allowed;
}

.font-select {
  position: relative;
}

.font-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
  color: var(--color-text-1);
  font-size: 13px;
  text-align: left;
}

.font-trigger:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.font-trigger-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.font-trigger-arrow {
  flex-shrink: 0;
  font-size: 9px;
  font-style: normal;
  color: var(--color-text-3);
}

.font-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 4px;
  padding: 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface-soft);
}

.font-search {
  height: 28px;
  font-size: 12px;
}

.font-empty {
  padding: 10px 4px;
  color: var(--color-text-3);
  font-size: 11px;
  text-align: center;
}

.font-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 180px;
  overflow-y: auto;
}

.font-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 4px;
  background-color: transparent;
  color: var(--color-text-1);
  font-size: 14px;
  text-align: left;
}

.font-option:hover {
  background-color: var(--color-surface-soft);
}

.font-option.is-selected {
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.font-option-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.font-option-flags {
  display: inline-flex;
  flex-shrink: 0;
  gap: 3px;
}

.font-option-flags em {
  padding: 0 3px;
  border-radius: 3px;
  background-color: var(--color-surface-soft);
  color: var(--color-text-3);
  font-size: 10px;
  font-style: normal;
  line-height: 15px;
}

.size-control {
  display: flex;
  align-items: center;
  gap: 8px;
}

.size-input {
  width: 68px;
  height: 28px;
  flex-shrink: 0;
  font-size: 12px;
}

.size-range {
  flex: 1;
  min-width: 0;
  accent-color: var(--color-primary);
}

.color-control {
  display: flex;
  align-items: center;
  gap: 8px;
}

.color-input {
  width: 34px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: 4px;
  background-color: transparent;
  cursor: pointer;
}

.color-hex {
  color: var(--color-text-2);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.segment {
  display: flex;
  gap: 6px;
}

.segment-btn {
  flex: 1;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
  color: var(--color-text-2);
  font-size: 12px;
  white-space: nowrap;
}

.segment-btn:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.segment-btn.is-active {
  border-color: var(--color-primary);
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.segment-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.page-number-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}

.nav-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex-direction: row;
  flex-shrink: 0;
  width: 68px;
  height: 30px;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  background-color: var(--color-surface);
  color: var(--color-text-2);
  transition:
    color 0.18s ease,
    border-color 0.18s ease,
    background-color 0.18s ease;
}

.nav-arrow svg {
  width: 18px;
  height: 18px;
}

.arrow-label {
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}

.nav-arrow:hover:not(:disabled) {
  border-color: var(--color-primary);
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.nav-arrow:disabled {
  cursor: not-allowed;
  opacity: 0.38;
}

.meta-list {
  display: flex;
  flex-direction: column;
}

.meta-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 0;
  border-bottom: 1px dashed var(--color-border);
  font-size: 13px;
}

.meta-list li span {
  flex-shrink: 0;
  color: var(--color-text-3);
}

.meta-list li strong {
  overflow: hidden;
  font-weight: 500;
  color: var(--color-text-1);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.archive-fields {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--color-border);
}

.archive-fields-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.archive-fields-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-1);
}

.archive-field-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.archive-field-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.archive-field-name {
  font-size: 12px;
  color: var(--color-text-3);
}

.archive-field-required {
  margin-left: 2px;
  font-style: normal;
  color: var(--color-danger);
}

.archive-field-control {
  display: flex;
  align-items: stretch;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}

.archive-field-control:focus-within {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
}

.archive-field-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 8px 0 12px;
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  font-size: 13px;
}

.archive-field-input:focus {
  border: none;
  box-shadow: none;
}

.archive-field-select {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  padding: 0;
  border: none;
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  transition:
    color 0.18s ease,
    background-color 0.18s ease;
}

.archive-field-select:hover {
  color: var(--color-primary);
  background-color: rgba(37, 99, 235, 0.08);
}

.archive-field-select:active {
  background-color: rgba(37, 99, 235, 0.14);
}

.archive-field-select.is-active {
  color: var(--color-primary);
  background-color: rgba(37, 99, 235, 0.12);
}

.archive-field-select:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.archive-field-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  transition:
    color 0.18s ease,
    background-color 0.18s ease;
}

.archive-field-btn:hover {
  color: var(--color-primary);
  background-color: rgba(37, 99, 235, 0.08);
}

.archive-field-btn:active {
  background-color: rgba(37, 99, 235, 0.14);
}

.archive-field-textarea {
  width: 100%;
  resize: vertical;
  font-size: 13px;
  line-height: 1.5;
  min-height: 80px;
  padding: 8px 10px;
  border: none !important;
  box-shadow: none !important;
  background: transparent;
}

.archive-field-edit-wrap {
  display: flex;
  flex-direction: column;
  width: 100%;
  padding: 6px 8px;
}

.archive-field-edit-actions {
  display: inline-flex;
  align-self: flex-end;
  gap: 0;
  margin-top: 6px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  overflow: hidden;
  background-color: transparent;
}

.archive-field-confirm,
.archive-field-cancel {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 8px;
  border: none;
  background-color: transparent;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  color: var(--color-text-3);
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.archive-field-confirm + .archive-field-cancel {
  border-left: 1px solid var(--color-border);
}

.archive-field-confirm:hover {
  color: var(--color-primary);
  background-color: rgba(37, 99, 235, 0.06);
}

.archive-field-cancel:hover {
  color: var(--color-text-1);
  background-color: var(--color-surface-soft);
}

.archive-fields-tip {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--color-text-3);
}

.action-bar {
  position: relative;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border-top: 1px solid var(--color-border);
  background-color: var(--color-surface);
}

.action-group {
  display: inline-flex;
  align-items: stretch;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
}

.history-group {
  margin-left: 6px;
}

.action-btn {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 34px;
  padding: 0;
  border: none;
  border-right: 1px solid var(--color-border);
  background-color: transparent;
  color: var(--color-text-2);
  transition:
    background-color 0.18s ease,
    color 0.18s ease;
}

.action-btn:first-child {
  border-top-left-radius: var(--radius-sm);
  border-bottom-left-radius: var(--radius-sm);
}

.action-btn:last-child {
  border-right: none;
  border-top-right-radius: var(--radius-sm);
  border-bottom-right-radius: var(--radius-sm);
}

.action-btn svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.action-btn:hover:not(:disabled) {
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.action-btn:disabled {
  cursor: not-allowed;
  color: var(--color-text-3);
}

.action-btn:disabled svg {
  opacity: 0.55;
}

.action-bar.is-busy .action-btn:disabled {
  cursor: progress;
}

.action-btn.is-active {
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.action-btn.danger:hover:not(:disabled) {
  background-color: var(--color-danger-soft);
  color: var(--color-danger);
}

.action-tip {
  position: absolute;
  top: calc(100% + 10px);
  left: 50%;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 10px;
  border-radius: 6px;
  background-color: rgba(17, 24, 39, 0.95);
  box-shadow: 0 10px 24px -12px rgba(15, 23, 42, 0.6);
  color: #fff;
  line-height: 1.35;
  text-align: left;
  white-space: nowrap;
  opacity: 0;
  visibility: hidden;
  transform: translateX(-50%) translateY(-4px);
  transition:
    opacity 0.16s ease,
    transform 0.16s ease,
    visibility 0.16s ease;
  pointer-events: none;
}

.action-tip::before {
  position: absolute;
  top: -4px;
  left: 50%;
  width: 8px;
  height: 8px;
  background-color: rgba(17, 24, 39, 0.95);
  transform: translateX(-50%) rotate(45deg);
  content: '';
}

.action-tip strong {
  font-size: 12px;
  font-weight: 600;
}

.action-tip em {
  font-size: 11px;
  font-style: normal;
  opacity: 0.75;
}

.action-tip-key {
  align-self: flex-start;
  margin-top: 4px;
  padding: 1px 6px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 4px;
  background-color: rgba(255, 255, 255, 0.14);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}

.action-btn:first-child .action-tip {
  left: 0;
  transform: translateX(0) translateY(-4px);
}

.action-btn:first-child .action-tip::before {
  left: 20px;
  transform: rotate(45deg);
}

.action-btn:last-child .action-tip {
  right: 0;
  left: auto;
  transform: translateX(0) translateY(-4px);
}

.action-btn:last-child .action-tip::before {
  right: 20px;
  left: auto;
  transform: rotate(45deg);
}

.action-btn:hover .action-tip,
.action-btn:focus-visible .action-tip {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}

.action-btn:first-child:hover .action-tip,
.action-btn:first-child:focus-visible .action-tip,
.action-btn:last-child:hover .action-tip,
.action-btn:last-child:focus-visible .action-tip {
  transform: translateX(0) translateY(0);
}

.empty-actions {
  display: flex;
  justify-content: center;
  padding-bottom: 32px;
}

.message-mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: rgba(15, 23, 42, 0.45);
}

.message-box {
  width: 380px;
  max-width: calc(100% - 40px);
  background-color: var(--color-surface);
  border-radius: var(--radius-md);
  box-shadow: 0 24px 48px -12px rgba(15, 23, 42, 0.35);
}

.message-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--color-border);
}

.message-body {
  padding: 18px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-text-2);
}

.message-foot {
  display: flex;
  justify-content: flex-end;
  padding: 0 18px 16px;
}

.close-btn {
  width: 28px;
  height: 28px;
  border-radius: var(--radius-sm);
  font-size: 18px;
  line-height: 1;
  color: var(--color-text-3);
}

.close-btn:hover {
  background-color: var(--color-surface-soft);
  color: var(--color-text-1);
}

@media (max-width: 1080px) {
  .editor {
    grid-template-columns: 1fr;
  }

  .canvas {
    min-height: 300px;
  }

  .canvas-stage {
    min-height: 268px;
  }
}

@media (max-width: 720px) {
  .arrow-label {
    display: none;
  }

  .nav-arrow {
    width: 60px;
    height: 28px;
  }
}
</style>