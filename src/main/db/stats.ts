import { getDatabase } from './connection'

export interface DashboardOverview {
  /** 批次总数 */
  batTotal: number
  /** 进行中批次数 */
  batInProgress: number
  /** 已完成批次数 */
  batCompleted: number
  /** 档案总数 */
  arcTotal: number
  /** 图像总数 */
  imageTotal: number
  /** 图像总大小（字节） */
  imageSizeBytes: number
  /** 已 OCR 识别的图像数（去重） */
  imageOcrTotal: number
}

export interface BatchStatusPoint {
  /** 状态标签：进行中 / 已完成 */
  status: string
  /** 数量 */
  count: number
}

export interface BatchStatPoint {
  /** 批次编号 */
  batCode: string
  /** 批次 ID */
  batId: string
  /** 档案数量 */
  arcCount: number
  /** 图像数量 */
  imageCount: number
}

export interface DailyImportPoint {
  /** yyyy-mm-dd */
  date: string
  /** 当日图像首次落库数量 */
  count: number
}

export type RecentActivity =
  | {
      type: 'batch_create'
      batId: string
      batCode: string
      time: string
    }
  | {
      type: 'batch_complete'
      batId: string
      batCode: string
      time: string
    }
  | {
      type: 'image_import'
      imageId: string
      fileName: string
      batCode: string
      arcName: string
      time: string
    }

/**
 * 工作台概览卡片数据（所有聚合均走 SQLite 原生 SUM/COUNT，不走内存）
 */
export function getDashboardOverview(): DashboardOverview {
  const db = getDatabase()

  const batAgg = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END) AS inProgress,
              SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS completed
         FROM batInfo`
    )
    .get() as { total: number; inProgress: number; completed: number }

  const arcTotal = db.prepare(`SELECT COUNT(*) AS count FROM arcInfo`).get() as {
    count: number
  }

  const imgAgg = db
    .prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(size), 0) AS size FROM arcImage`)
    .get() as { total: number; size: number }

  const imageOcrTotal = db
    .prepare(`SELECT COUNT(DISTINCT imageId) AS count FROM arcImageOcr`)
    .get() as { count: number }

  return {
    batTotal: batAgg.total as number,
    batInProgress: (batAgg.inProgress as number) ?? 0,
    batCompleted: (batAgg.completed as number) ?? 0,
    arcTotal: arcTotal.count as number,
    imageTotal: imgAgg.total as number,
    imageSizeBytes: (imgAgg.size as number) ?? 0,
    imageOcrTotal: imageOcrTotal.count as number
  }
}

/**
 * 批次状态分布（用于饼图 / 条形图）
 */
export function getBatchStatusDistribution(): BatchStatusPoint[] {
  const rows = getDatabase()
    .prepare(
      `SELECT status, COUNT(*) AS count
         FROM batInfo
         GROUP BY status
         ORDER BY status ASC`
    )
    .all() as Array<{ status: number; count: number }>

  const label = (s: number): string => (s === 1 ? '已完成' : '进行中')
  return rows.map((r) => ({ status: label(r.status), count: r.count as number }))
}

/**
 * Top N 批次的档案 / 图像数量对比
 */
export function getTopBatchImageStats(limit = 8): BatchStatPoint[] {
  const rows = getDatabase()
    .prepare(
      `SELECT b.batId,
              b.batCode,
              COUNT(DISTINCT a.arcId) AS arcCount,
              COUNT(i.imageId) AS imageCount
         FROM batInfo b
         LEFT JOIN arcInfo a ON a.batId = b.batId
         LEFT JOIN arcImage i ON i.arcId = a.arcId
        GROUP BY b.batId, b.batCode
        ORDER BY imageCount DESC
        LIMIT ?`
    )
    .all(limit) as Array<{ batId: string; batCode: string; arcCount: number; imageCount: number }>

  return rows.map((r) => ({
    batId: r.batId,
    batCode: r.batCode,
    arcCount: r.arcCount as number,
    imageCount: r.imageCount as number
  }))
}

/**
 * 近 N 日图像导入量（按 arcImageHistory seqNo=0 的落库时间分组，更准确）
 * @param days 天数，默认 7
 */
export function getRecentDailyImport(days = 7): DailyImportPoint[] {
  const db = getDatabase()

  // 先做一张包含最近 N 天所有日期的临时表，方便左连接补零
  const dateList: string[] = []
  const now = new Date()
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now)
    d.setDate(now.getDate() - i)
    dateList.push(d.toISOString().slice(0, 10))
  }

  const rows = db
    .prepare(
      `SELECT substr(timeOfCreate, 1, 10) AS day,
              COUNT(*) AS count
         FROM arcImageHistory
        WHERE seqNo = 0
          AND timeOfCreate >= date('now', ?)
        GROUP BY substr(timeOfCreate, 1, 10)`
    )
    .all(`-${days - 1} days`) as Array<{ day: string; count: number }>

  const map = new Map<string, number>(rows.map((r) => [r.day, r.count as number]))

  return dateList.map((d) => ({ date: d, count: map.get(d) ?? 0 }))
}

/**
 * 最近活动列表：批次创建 / 批次完成 / 图像导入（取最近 12 条，按时间倒序）
 */
export function getRecentActivities(limit = 12): RecentActivity[] {
  const db = getDatabase()

  const batRows = db
    .prepare(
      `SELECT batId, batCode, timeOfCreate, status
         FROM batInfo
        ORDER BY timeOfCreate DESC
        LIMIT ${limit}`
    )
    .all() as Array<{ batId: string; batCode: string; timeOfCreate: string; status: number }>

  const imgRows = db
    .prepare(
      `SELECT i.imageId,
              i.fileName,
              iw.timeOfCreate,
              a.arcId,
              a.arcName,
              b.batCode,
              b.batId
         FROM arcImageHistory iw
         JOIN arcImage i ON i.imageId = iw.imageId
         JOIN arcInfo a ON a.arcId = i.arcId
         JOIN batInfo b ON b.batId = a.batId
        WHERE iw.seqNo = 0
        ORDER BY iw.timeOfCreate DESC
        LIMIT ${limit}`
    )
    .all() as Array<{
    imageId: string
    fileName: string
    timeOfCreate: string
    arcName: string
    batCode: string
    batId: string
  }>

  const list: RecentActivity[] = [
    ...batRows.map(
      (r): RecentActivity =>
        r.status === 1
          ? { type: 'batch_complete', batId: r.batId, batCode: r.batCode, time: r.timeOfCreate }
          : { type: 'batch_create', batId: r.batId, batCode: r.batCode, time: r.timeOfCreate }
    ),
    ...imgRows.map(
      (r): RecentActivity => ({
        type: 'image_import',
        imageId: r.imageId,
        fileName: r.fileName,
        batCode: r.batCode,
        arcName: r.arcName,
        time: r.timeOfCreate
      })
    )
  ]

  // 按时间倒序取最近 limit 条
  return list
    .sort((a, b) => a.time < b.time ? 1 : a.time > b.time ? -1 : 0)
    .slice(0, limit)
}
