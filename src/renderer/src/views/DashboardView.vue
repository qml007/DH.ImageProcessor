<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import * as echarts from 'echarts'
import type {
  DashboardOverviewData,
  DashboardRecentActivity
} from '../../../preload/index.d'

const loading = ref(true)
const updatedAt = ref('')

const overview = ref<DashboardOverviewData | null>(null)
const batchStatusData = ref<Array<{ status: string; count: number }>>([])
const batchImageStatsData = ref<
  Array<{ batCode: string; arcCount: number; imageCount: number }>
>([])
const recentImportsData = ref<Array<{ date: string; count: number }>>([])
const activities = ref<DashboardRecentActivity[]>([])

// ECharts 容器 ref
const statusChartRef = ref<HTMLDivElement | null>(null)
const imageStatsChartRef = ref<HTMLDivElement | null>(null)
const trendChartRef = ref<HTMLDivElement | null>(null)

let statusChart: echarts.ECharts | null = null
let imageStatsChart: echarts.ECharts | null = null
let trendChart: echarts.ECharts | null = null

const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const ocrProgress = computed(() => {
  if (!overview.value) return 0
  if (!overview.value.imageTotal) return 0
  return Math.round((overview.value.imageOcrTotal / overview.value.imageTotal) * 100)
})

const formatTime = (iso: string): string => {
  try {
    const d = new Date(iso)
    if (isNaN(d.getTime())) return iso
    return d.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch {
    return iso
  }
}

const activityLabel = (a: DashboardRecentActivity): string => {
  switch (a.type) {
    case 'batch_create':
      return `创建批次「${a.batCode}」`
    case 'batch_complete':
      return `批次「${a.batCode}」标记为已完成`
    case 'image_import':
      return `导入「${a.batCode} / ${a.arcName} / ${a.fileName}」`
  }
}

const activityTag = (a: DashboardRecentActivity): string => {
  switch (a.type) {
    case 'batch_create':
      return 'tag-primary'
    case 'batch_complete':
      return 'tag-success'
    case 'image_import':
      return 'tag-default'
  }
}

const activityTypeName = (a: DashboardRecentActivity): string => {
  switch (a.type) {
    case 'batch_create':
      return '批次创建'
    case 'batch_complete':
      return '批次完成'
    case 'image_import':
      return '图像导入'
  }
}

const loadData = async (): Promise<void> => {
  loading.value = true
  try {
    const [o, bs, bi, ri, ra] = await Promise.all([
      window.api.dashboardGetOverview(),
      window.api.dashboardGetBatchStatus(),
      window.api.dashboardGetBatchImageStats(),
      window.api.dashboardGetRecentImports(),
      window.api.dashboardGetRecentActivities()
    ])

    const ov = o as { ok: boolean; data?: DashboardOverviewData }
    const bsResult = bs as { ok: boolean; data?: typeof batchStatusData.value }
    const biResult = bi as { ok: boolean; data?: typeof batchImageStatsData.value }
    const riResult = ri as { ok: boolean; data?: typeof recentImportsData.value }
    const raResult = ra as { ok: boolean; data?: DashboardRecentActivity[] }

    if (ov.ok && ov.data) overview.value = ov.data
    if (bsResult.ok && bsResult.data) batchStatusData.value = bsResult.data
    if (biResult.ok && biResult.data) batchImageStatsData.value = biResult.data
    if (riResult.ok && riResult.data) recentImportsData.value = riResult.data
    if (raResult.ok && raResult.data) activities.value = raResult.data

    updatedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  } catch (error) {
    console.error('加载工作台数据失败', error)
  } finally {
    loading.value = false
    await nextTick()
    initCharts()
  }
}

const initCharts = (): void => {
  disposeCharts()

  const fontColor = getComputedStyle(document.body).getPropertyValue('--color-text-2').trim() || '#6b7280'
  const axisLineColor = getComputedStyle(document.body).getPropertyValue('--color-border').trim() || '#e5e7eb'

  if (statusChartRef.value && batchStatusData.value.length) {
    statusChart = echarts.init(statusChartRef.value)
    statusChart.setOption({
      tooltip: { trigger: 'item', formatter: '{b}：{c} ({d}%)' },
      legend: { bottom: 0, textStyle: { color: fontColor } },
      series: [
        {
          type: 'pie',
          radius: ['46%', '72%'],
          center: ['50%', '44%'],
          avoidLabelOverlap: false,
          itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
          label: { show: true, formatter: '{b}\n{c} 个', color: fontColor },
          data: batchStatusData.value.map((item) => ({
            name: item.status,
            value: item.count,
            itemStyle: {
              color: item.status === '已完成' ? '#16a34a' : '#2563eb'
            }
          }))
        }
      ]
    })
  }

  if (imageStatsChartRef.value && batchImageStatsData.value.length) {
    imageStatsChart = echarts.init(imageStatsChartRef.value)
    imageStatsChart.setOption({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { top: 0, textStyle: { color: fontColor } },
      grid: { left: 50, right: 20, top: 36, bottom: 36, containLabel: true },
      xAxis: {
        type: 'category',
        data: batchImageStatsData.value.map((item) => item.batCode),
        axisLabel: { color: fontColor, rotate: batchImageStatsData.value.length > 5 ? 25 : 0 },
        axisLine: { lineStyle: { color: axisLineColor } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: fontColor },
        splitLine: { lineStyle: { color: axisLineColor } }
      },
      series: [
        {
          name: '档案数',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: '#94a3b8', borderRadius: [4, 4, 0, 0] },
          data: batchImageStatsData.value.map((item) => item.arcCount)
        },
        {
          name: '图像数',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: '#2563eb', borderRadius: [4, 4, 0, 0] },
          data: batchImageStatsData.value.map((item) => item.imageCount)
        }
      ]
    })
  }

  if (trendChartRef.value && recentImportsData.value.length) {
    trendChart = echarts.init(trendChartRef.value)
    const dates = recentImportsData.value.map((item) => item.date.slice(5))
    const counts = recentImportsData.value.map((item) => item.count)

    trendChart.setOption({
      tooltip: { trigger: 'axis' },
      grid: { left: 44, right: 20, top: 24, bottom: 32, containLabel: true },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: dates,
        axisLabel: { color: fontColor },
        axisLine: { lineStyle: { color: axisLineColor } }
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: fontColor },
        splitLine: { lineStyle: { color: axisLineColor } }
      },
      series: [
        {
          type: 'line',
          smooth: true,
          symbol: 'circle',
          symbolSize: 6,
          data: counts,
          lineStyle: { width: 2.5, color: '#2563eb' },
          itemStyle: { color: '#2563eb' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(37, 99, 235, 0.35)' },
              { offset: 1, color: 'rgba(37, 99, 235, 0.04)' }
            ])
          }
        }
      ]
    })
  }
}

const disposeCharts = (): void => {
  statusChart?.dispose()
  statusChart = null
  imageStatsChart?.dispose()
  imageStatsChart = null
  trendChart?.dispose()
  trendChart = null
}

const handleResize = (): void => {
  statusChart?.resize()
  imageStatsChart?.resize()
  trendChart?.resize()
}

const refresh = (): void => {
  void loadData()
}

onMounted(() => {
  void loadData()
  window.addEventListener('resize', handleResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  disposeCharts()
})
</script>

<template>
  <div>
    <div class="page-header">
      <div>
        <h2 class="page-title">工作台</h2>
        <p class="page-description">系统运行概况 · 批次 {{ overview?.batTotal ?? 0 }} · 档案 {{ overview?.arcTotal ?? 0 }} · 图像 {{ overview?.imageTotal ?? 0 }}</p>
      </div>
      <div class="page-actions">
        <span v-if="updatedAt" class="updated-at">更新于 {{ updatedAt }}</span>
        <button class="btn" type="button" :disabled="loading" @click="refresh">
          {{ loading ? '加载中…' : '刷新数据' }}
        </button>
      </div>
    </div>

    <!-- 4 个统计卡片 -->
    <div class="stat-grid">
      <div class="card stat-card">
        <div class="stat-head">
          <span class="stat-label">批次总数</span>
          <span class="stat-icon" style="color:#2563eb;background-color:#eef4ff">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M3 9h18" /><path d="M8 13h4" />
            </svg>
          </span>
        </div>
        <strong class="stat-value">{{ overview?.batTotal ?? 0 }}</strong>
        <div class="stat-foot">
          <span class="stat-pill stat-pill-primary">进行中 {{ overview?.batInProgress ?? 0 }}</span>
          <span class="stat-pill stat-pill-success">已完成 {{ overview?.batCompleted ?? 0 }}</span>
        </div>
      </div>

      <div class="card stat-card">
        <div class="stat-head">
          <span class="stat-label">档案总数</span>
          <span class="stat-icon" style="color:#d97706;background-color:#fff4e5">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
          </span>
        </div>
        <strong class="stat-value">{{ overview?.arcTotal ?? 0 }}</strong>
        <div class="stat-foot">
          <span class="stat-desc">档案是批次下图像分组管理的基本单元</span>
        </div>
      </div>

      <div class="card stat-card">
        <div class="stat-head">
          <span class="stat-label">图像总数</span>
          <span class="stat-icon" style="color:#7c3aed;background-color:#f3eaff">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" />
            </svg>
          </span>
        </div>
        <strong class="stat-value">{{ overview?.imageTotal ?? 0 }}</strong>
        <div class="stat-foot">
          <span class="stat-desc">总容量 {{ formatSize(overview?.imageSizeBytes ?? 0) }}</span>
        </div>
      </div>

      <div class="card stat-card">
        <div class="stat-head">
          <span class="stat-label">OCR 覆盖进度</span>
          <span class="stat-icon" style="color:#16a34a;background-color:#e8f7ee">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 19V9" /><path d="M10 19V5" /><path d="M16 19v-7" /><path d="M22 19V8" />
            </svg>
          </span>
        </div>
        <strong class="stat-value">{{ ocrProgress }}%</strong>
        <div class="stat-foot">
          <div class="progress-wrap">
            <div class="progress-bar" :style="{ width: `${ocrProgress}%` }"></div>
          </div>
          <span class="stat-desc">{{ overview?.imageOcrTotal ?? 0 }} / {{ overview?.imageTotal ?? 0 }} 张已识别</span>
        </div>
      </div>
    </div>

    <!-- 图表区 -->
    <div class="content-grid">
      <section class="card chart-card">
        <div class="card-header">
          <h3 class="card-title">批次状态分布</h3>
          <span v-if="!batchStatusData.length" class="tag tag-default">暂无数据</span>
        </div>
        <div v-if="batchStatusData.length" ref="statusChartRef" class="echart-box"></div>
        <div v-else class="chart-empty">尚未创建批次</div>
      </section>

      <section class="card chart-card">
        <div class="card-header">
          <h3 class="card-title">各批次档案 / 图像对比</h3>
          <span v-if="!batchImageStatsData.length" class="tag tag-default">暂无数据</span>
        </div>
        <div v-if="batchImageStatsData.length" ref="imageStatsChartRef" class="echart-box"></div>
        <div v-else class="chart-empty">尚未导入图像</div>
      </section>
    </div>

    <!-- 近 7 日导入趋势 -->
    <section class="card chart-card">
      <div class="card-header">
        <h3 class="card-title">近 7 日图像导入趋势</h3>
        <span v-if="!recentImportsData.length" class="tag tag-default">暂无数据</span>
      </div>
      <div v-if="recentImportsData.length" ref="trendChartRef" class="echart-box echart-box-lg"></div>
      <div v-else class="chart-empty">最近 7 天没有导入记录</div>
    </section>

    <!-- 最近活动 -->
    <section class="card">
      <div class="card-header">
        <h3 class="card-title">最近活动</h3>
      </div>
      <div v-if="activities.length" class="table-wrapper">
        <table class="table">
          <thead>
            <tr>
              <th>类型</th>
              <th>详情</th>
              <th>时间</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, idx) in activities" :key="idx">
              <td><span class="tag" :class="activityTag(item)">{{ activityTypeName(item) }}</span></td>
              <td>{{ activityLabel(item) }}</td>
              <td>{{ formatTime(item.time) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="chart-empty">暂无活动记录</div>
    </section>
  </div>
</template>

<style scoped>
.updated-at {
  font-size: 12px;
  color: var(--color-text-3);
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.stat-card {
  padding: 18px 20px;
}

.stat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.stat-label {
  font-size: 13px;
  color: var(--color-text-2);
}

.stat-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
}

.stat-icon svg {
  width: 18px;
  height: 18px;
}

.stat-value {
  display: block;
  margin-top: 10px;
  font-size: 26px;
  font-weight: 600;
  line-height: 1.2;
}

.stat-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--color-text-3);
  flex-wrap: wrap;
}

.stat-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 500;
}

.stat-pill-primary {
  color: #2563eb;
  background-color: #eef4ff;
}

.stat-pill-success {
  color: #16a34a;
  background-color: #e8f7ee;
}

.stat-desc {
  font-size: 12px;
  color: var(--color-text-3);
}

.progress-wrap {
  width: 80px;
  height: 6px;
  border-radius: 3px;
  background-color: var(--color-border);
  overflow: hidden;
}

.progress-bar {
  height: 100%;
  border-radius: 3px;
  background: linear-gradient(90deg, #16a34a, #22c55e);
  transition: width 0.3s ease;
}

.content-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  margin: 16px 0;
}

.chart-card {
  min-height: 320px;
}

.echart-box {
  width: 100%;
  height: 280px;
}

.echart-box-lg {
  height: 280px;
}

.chart-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 240px;
  color: var(--color-text-3);
  font-size: 13px;
}

@media (max-width: 1200px) {
  .stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 900px) {
  .content-grid {
    grid-template-columns: 1fr;
  }
}
</style>
