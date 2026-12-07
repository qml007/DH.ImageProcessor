<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  RouterLink,
  RouterView,
  useRoute,
  useRouter,
  type RouteLocationNormalizedLoaded
} from 'vue-router'
import { consumeTabReplace } from '../utils/tabs'
import { imageStore } from '../stores/imageStore'
import type { LicenseResult, LicenseInfoResult } from '../../../preload/index.d'

interface MenuItem {
  path: string
  label: string
  icon: string[]
  badge?: string
}

interface MenuGroup {
  title: string
  items: MenuItem[]
}

const route = useRoute()
const router = useRouter()

const keyword = ref('')
const license = ref<LicenseResult | null>(null)
const isCollapsed = ref(false)
const toggleSidebar = (): void => {
  isCollapsed.value = !isCollapsed.value
}

onMounted(async () => {
  try {
    const result = await window.api.getLicense()
    if ((result as LicenseResult).ok) license.value = result as LicenseResult
  } catch {
    // 授权已在主进程验证失败就退出了，这里一般不会跑到
  }
})

// ---------- 更新授权对话框 ----------
const showLicenseDialog = ref(false)
const licenseInfo = ref<LicenseInfoResult | null>(null)
const selectedLicensePath = ref('')
const selectedLicenseName = ref('')
const installing = ref(false)
const installMessage = ref('')
const installOk = ref(false)

watch(showLicenseDialog, async (val) => {
  if (!val) return
  installMessage.value = ''
  selectedLicensePath.value = ''
  selectedLicenseName.value = ''
  try {
    licenseInfo.value = (await window.api.getLicenseInfo()) as LicenseInfoResult
  } catch {
    licenseInfo.value = null
  }
})

async function pickLicense(): Promise<void> {
  try {
    const result = await window.api.pickLicenseFile()
    if ((result as { canceled: boolean }).canceled) return
    const r = result as { path?: string; name?: string }
    selectedLicensePath.value = r.path ?? ''
    selectedLicenseName.value = r.name ?? ''
    installMessage.value = ''
  } catch {
    installMessage.value = '选择文件失败'
    installOk.value = false
  }
}

async function installNewLicense(): Promise<void> {
  if (!selectedLicensePath.value) return
  installing.value = true
  installMessage.value = ''
  try {
    const result = (await window.api.installLicense(selectedLicensePath.value)) as {
      ok: boolean
      message?: string
      customer?: string
      expireAt?: string
    }
    if (result.ok) {
      installOk.value = true
      installMessage.value = `安装成功！授权用户：${result.customer ?? '--'}，到期：${result.expireAt ?? '--'}`
      // 刷新当前界面的授权信息（主进程已经重新验过 license 了）
      const fresh = (await window.api.getLicense()) as LicenseResult
      if (fresh.ok) license.value = fresh
    } else {
      installOk.value = false
      installMessage.value = result.message ?? '验证失败'
    }
  } catch (error) {
    installOk.value = false
    installMessage.value = `安装异常：${(error as Error).message ?? error}`
  } finally {
    installing.value = false
  }
}

const menuGroups: MenuGroup[] = [
  {
    title: '概览',
    items: [
      {
        path: '/dashboard',
        label: '工作台',
        icon: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z']
      }
    ]
  },
  {
    title: '业务管理',
    items: [
      /* {
        path: '/users',
        label: '用户管理',
        badge: '6',
        icon: [
          'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2',
          'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
          'M22 21v-2a4 4 0 0 0-3-3.87',
          'M16 3.13a4 4 0 0 1 0 7.75'
        ]
      }, */
      {
        path: '/images',
        label: '图像处理',
        icon: ['M3 5h18v14H3z', 'M3 15.5l4.5-4.5 4 4 3-3 6.5 6.5', 'M15.5 9.5h.01']
      },
      {
        path: '/batches',
        label: '批次',
        icon: [
          'M4 19.5A2.5 2.5 0 0 1 6.5 17H20',
          'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z',
          'M9 7h7',
          'M9 11h7'
        ]
      },
      {
        path: '/ai-chat',
        label: 'AI对话',
        icon: ['M21 11.5a8.5 8.5 0 0 1-8.5 8.5H7l-4 3v-7.2A8.5 8.5 0 1 1 21 11.5z', 'M9 11h.01', 'M12.5 11h.01', 'M16 11h.01']
      }
    ]
  },
  {
    title: '设置',
    items: [
      {
        path: '/archives-types',
        label: '档案类型',
        icon: [
          'M3 7h18',
          'M3 12h18',
          'M3 17h10',
          'M14 4h7v7h-7z',
          'M16.5 7.5l1.5 1.5 2-2'
        ]
      },
      {
        path: '/ai-services',
        label: 'AI服务',
        icon: [
          'M12 3l1.8 4.9L18.7 9.7 13.8 11.5 12 16.4 10.2 11.5 5.3 9.7 10.2 7.9z',
          'M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z',
          'M5 15l.7 1.8L7.5 17.5 5.7 18.2 5 20l-.7-1.8L2.5 17.5l1.8-.7z'
        ]
      },
      {
        path: '/hotkey-settings',
        label: '自定义快捷键',
        icon: ['M3 7h18v10H3z', 'M7 11h.01', 'M10.5 11h.01', 'M14 11h.01', 'M17 11h.01', 'M7 14h10']
      }
    ]
  }
]

const bottomMenus: MenuItem[] = [
  {
    path: '/settings',
    label: '系统设置',
    icon: [
      'M4 7h6',
      'M14 7h6',
      'M4 17h2',
      'M10 17h10',
      'M12 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
      'M8 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4'
    ]
  }
]

interface TabItem {
  path: string
  title: string
  /** 视图组件名，KeepAlive 的 include 需要按组件名匹配 */
  component: string
}

/** 路由名 → 视图组件名 */
const routeViewNames: Record<string, string> = {
  dashboard: 'DashboardView',
  users: 'UsersView',
  images: 'ImportImagesView',
  'image-edit': 'ImageEditView',
  settings: 'SettingsView',
  'archives-types': 'ArchivesTypeView',
  'archives-type-fields': 'ArchivesFieldsView',
  'ai-services': 'AIServiceView',
  'hotkey-settings': 'HotKeySettingView',
  batches: 'BatInfoView',
  'batch-fields': 'BatFieldsView',
  'ai-chat': 'AIChatView'
}

const tabs = ref<TabItem[]>([])
const tabBarRef = ref<HTMLElement | null>(null)

const resolveTabTitle = (target: RouteLocationNormalizedLoaded): string => {
  const base = (target.meta.title as string) ?? '页面'

  // 图像编辑页面向整个批次，标题展示批次编号而非图片 id
  if (target.name === 'image-edit') {
    return imageStore.batCode ? `${base} · ${imageStore.batCode}` : base
  }

  const param = target.params.id ?? target.params.typeId ?? target.params.batId
  if (!param) return base

  const text = Array.isArray(param) ? param.join('/') : param
  return `${base} · ${text.length > 10 ? `${text.slice(0, 6)}…` : text}`
}

/** 标签文本：编辑页实时跟随当前批次编号 */
const tabLabel = (tab: TabItem): string => {
  if (!tab.path.startsWith('/images/edit')) return tab.title
  return imageStore.batCode ? `图像编辑 · ${imageStore.batCode}` : '图像编辑'
}

const openTab = (target: RouteLocationNormalizedLoaded, previousPath?: string): void => {
  if (!target.name) return

  // 编辑页内切换图片/档案：用目标页替换当前标签，而不是新开标签
  if (previousPath && previousPath !== target.path && consumeTabReplace(target.path)) {
    const previousIndex = tabs.value.findIndex((tab) => tab.path === previousPath)
    if (previousIndex !== -1) {
      const alreadyOpen = tabs.value.some(
        (tab, index) => index !== previousIndex && tab.path === target.path
      )
      if (alreadyOpen) {
        tabs.value.splice(previousIndex, 1)
      } else {
        tabs.value[previousIndex] = {
          path: target.path,
          title: resolveTabTitle(target),
          component: routeViewNames[String(target.name)] ?? ''
        }
      }
      return
    }
  }

  if (tabs.value.some((tab) => tab.path === target.path)) return

  tabs.value.push({
    path: target.path,
    title: resolveTabTitle(target),
    component: routeViewNames[String(target.name)] ?? ''
  })
}

const cachedViews = computed(() =>
  Array.from(new Set(tabs.value.map((tab) => tab.component).filter(Boolean)))
)

/** 编辑页在不同图片间切换时复用同一实例，字段值跟随档案而非单张图片 */
const resolveViewKey = (target: RouteLocationNormalizedLoaded): string =>
  target.name === 'image-edit' ? 'image-edit' : target.path

const activateTab = (target: TabItem): void => {
  if (route.path !== target.path) void router.push(target.path)
}

const closeTab = (target: TabItem): void => {
  const index = tabs.value.findIndex((tab) => tab.path === target.path)
  if (index === -1) return

  tabs.value.splice(index, 1)
  if (route.path !== target.path) return

  // 关闭的是当前页：切换到相邻标签；全部关闭时回到工作台
  const neighbor = tabs.value[index] ?? tabs.value[index - 1]
  if (neighbor) {
    void router.push(neighbor.path)
  } else if (route.path === '/dashboard') {
    openTab(route)
  } else {
    void router.push('/dashboard')
  }
}

const scrollActiveTabIntoView = async (): Promise<void> => {
  await nextTick()
  tabBarRef.value
    ?.querySelector<HTMLElement>('.tab-item.active')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

watch(
  () => route.path,
  (_path, previousPath) => {
    openTab(route, previousPath)
    void scrollActiveTabIntoView()
  },
  { immediate: true }
)

const currentTitle = computed(() => (route.meta.title as string) ?? '工作台')

const isActive = (path: string): boolean => route.path === path || route.path.startsWith(`${path}/`)

const handleSearch = (): void => {
  router.push({ path: '/users', query: { keyword: keyword.value } })
}
</script>

<template>
  <div class="layout">
    <aside class="sidebar" :class="{ collapsed: isCollapsed }">
      <div class="brand">
        <img class="brand-logo" src="../assets/dh.png" alt="logo" />
        <div class="brand-text">
          <strong>德鸿图像处理系统</strong>
          <span>DH.ImageProcessor</span>
        </div>
        <button
          class="collapse-btn"
          type="button"
          :title="isCollapsed ? '展开菜单' : '折叠菜单'"
          @click="toggleSidebar"
        >
          <svg
            class="collapse-icon"
            :class="{ 'is-collapsed': isCollapsed }"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      </div>

      <nav class="nav">
        <div v-for="group in menuGroups" :key="group.title" class="nav-group">
          <p class="nav-group-title">{{ group.title }}</p>
          <RouterLink
            v-for="item in group.items"
            :key="item.path"
            :to="item.path"
            class="nav-item"
            :class="{ active: isActive(item.path) }"
            :title="isCollapsed ? item.label : undefined"
          >
            <svg
              class="nav-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path v-for="d in item.icon" :key="d" :d="d" />
            </svg>
            <span class="nav-label">{{ item.label }}</span>
            <span v-if="item.badge" class="nav-badge">{{ item.badge }}</span>
          </RouterLink>
        </div>
      </nav>

      <div class="nav-bottom">
        <RouterLink
          v-for="item in bottomMenus"
          :key="item.path"
          :to="item.path"
          class="nav-item"
          :class="{ active: isActive(item.path) }"
          :title="isCollapsed ? item.label : undefined"
        >
          <svg
            class="nav-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path v-for="d in item.icon" :key="d" :d="d" />
          </svg>
          <span class="nav-label">{{ item.label }}</span>
        </RouterLink>
      </div>

      <div class="sidebar-footer">
        <span class="status-dot"></span>
        <span class="footer-text">系统运行正常</span>
      </div>
    </aside>

    <div class="main">
      <header class="topbar">
        <div class="topbar-left">
          <h1 class="topbar-title">{{ currentTitle }}</h1>
          <p class="breadcrumb">
            <span>首页</span>
            <span class="separator">/</span>
            <span class="current">{{ currentTitle }}</span>
          </p>
        </div>

        <div class="topbar-right">
          <label class="search-box">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            >
              <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              v-model="keyword"
              type="text"
              placeholder="搜索用户、功能..."
              @keyup.enter="handleSearch"
            />
          </label>

          <button class="icon-btn" type="button" title="通知">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            >
              <path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6z" />
              <path d="M10 19a2 2 0 0 0 4 0" />
            </svg>
            <span class="badge-dot"></span>
          </button>

          <div class="user-chip clickable" @click="showLicenseDialog = true" :title="'点击查看/更新授权'">
            <span class="avatar customer-avatar">{{ license?.customer?.slice(0, 1) ?? '授' }}</span>
            <div class="user-info">
              <strong class="customer-name">{{ license?.customer ?? '未授权' }}</strong>
              <span class="license-sub" v-if="license">授权到期 · {{ license.expireAt ?? '--' }}</span>
              <span class="license-sub" v-else>点击激活授权</span>
            </div>
          </div>
        </div>
      </header>

      <!-- 更新授权对话框 -->
      <dialog v-if="showLicenseDialog" class="license-dialog" @click.self="showLicenseDialog = false">
        <div class="license-dialog__body">
          <div class="license-dialog__header">
            <h3>授权信息</h3>
            <button class="license-dialog__close" @click="showLicenseDialog = false" aria-label="关闭">✕</button>
          </div>

          <!-- 当前授权信息 -->
          <section class="license-info">
            <div class="license-info__row">
              <span class="license-info__label">授权用户</span>
              <span class="license-info__value">{{ license?.customer ?? '--' }}</span>
            </div>
            <div class="license-info__row">
              <span class="license-info__label">App Code</span>
              <span class="license-info__value mono">{{ licenseInfo?.appCode ?? '--' }}</span>
            </div>
            <div class="license-info__row">
              <span class="license-info__label">机器识别码</span>
              <span class="license-info__value mono">{{ licenseInfo?.machineCode ?? '--' }}</span>
            </div>
            <div class="license-info__row">
              <span class="license-info__label">发证日期</span>
              <span class="license-info__value">{{ license?.issuedAt ?? '--' }}</span>
            </div>
            <div class="license-info__row">
              <span class="license-info__label">有效日期</span>
              <span class="license-info__value">{{ license?.expireAt ?? '--' }}</span>
            </div>
          </section>

          <!-- 分隔线 -->
          <hr class="license-dialog__divider" />

          <!-- 导入新证书 -->
          <section class="license-update">
            <h4>更新授权证书</h4>
            <div class="license-update__file">
              <input
                class="license-update__input"
                type="text"
                :value="selectedLicenseName"
                placeholder="尚未选择证书文件"
                readonly
              />
              <button class="license-update__browse" type="button" :disabled="installing" @click="pickLicense">浏览...</button>
            </div>
            <button
              class="license-update__install"
              type="button"
              :disabled="!selectedLicensePath || installing"
              @click="installNewLicense"
            >
              {{ installing ? '验证中...' : '验证并安装证书' }}
            </button>
            <div v-if="installMessage" class="license-update__msg" :class="{ ok: installOk, err: !installOk }">
              {{ installMessage }}
            </div>
          </section>
        </div>
      </dialog>

      <div ref="tabBarRef" class="tabbar">
        <div
          v-for="tab in tabs"
          :key="tab.path"
          class="tab-item"
          :class="{ active: route.path === tab.path }"
          @click="activateTab(tab)"
        >
          <span class="tab-label" :title="tabLabel(tab)">{{ tabLabel(tab) }}</span>
          <button
            class="tab-close"
            type="button"
            :title="`关闭 ${tabLabel(tab)}`"
            @click.stop="closeTab(tab)"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.4"
              stroke-linecap="round"
            >
              <path d="M6 6l12 12" />
              <path d="M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>

      <main class="content">
        <RouterView v-slot="{ Component, route: activeRoute }">
          <KeepAlive :include="cachedViews" :max="12">
            <component :is="Component" :key="resolveViewKey(activeRoute)" />
          </KeepAlive>
        </RouterView>
      </main>
    </div>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  height: 100%;
  overflow: hidden;
}

.sidebar {
  display: flex;
  flex-direction: column;
  width: 232px;
  flex-shrink: 0;
  background-color: var(--color-sidebar);
  color: var(--color-sidebar-text);
  transition: width 0.25s ease;
  overflow: hidden;
}

.sidebar.collapsed {
  width: 64px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 60px;
  padding: 0 14px 0 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  position: relative;
}

.sidebar.collapsed .brand {
  padding: 0 10px;
  justify-content: center;
  gap: 0;
}

.collapse-btn {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  /* background-color: rgba(255, 255, 255, 0.08); */
  color: rgba(255, 255, 255, 0.6);
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.18s ease;
}

.collapse-btn:hover {
  background-color: rgba(255, 255, 255, 0.16);
  color: #fff;
}

.collapse-icon {
  width: 14px;
  height: 14px;
  transition: transform 0.25s ease;
}

.collapse-icon.is-collapsed {
  transform: rotate(180deg);
}

.sidebar.collapsed .collapse-btn {
  position: static;
  transform: none;
  margin-left: 6px;
  /* background-color: rgba(255, 255, 255, 0.08); */
}

.brand-logo {
  width: 30px;
  height: 30px;
  -webkit-user-drag: none;
}

.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.3;
}

.brand-text strong {
  font-size: 14px;
  font-weight: 600;
  color: #fff;
}

.brand-text span {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.45);
}

.nav {
  flex: 1;
  padding: 16px 10px;
  overflow-y: auto;
}

.nav-group + .nav-group {
  margin-top: 18px;
}

.nav-group-title {
  padding: 0 10px 8px;
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.32);
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  color: var(--color-sidebar-text);
  transition:
    background-color 0.18s ease,
    color 0.18s ease;
}

.nav-item:hover {
  background-color: var(--color-sidebar-hover);
  color: #fff;
}

.nav-item.active {
  background-color: var(--color-primary);
  color: var(--color-sidebar-active);
}

.nav-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.nav-label {
  flex: 1;
}

.nav-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 18px;
  padding: 0 6px;
  border-radius: 9px;
  background-color: rgba(255, 255, 255, 0.14);
  font-size: 11px;
  color: #fff;
}

.nav-item.active .nav-badge {
  background-color: rgba(255, 255, 255, 0.24);
}

.nav-bottom {
  padding: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.sidebar-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 20px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  font-size: 12px;
  color: rgba(255, 255, 255, 0.4);
  transition: padding 0.25s ease;
}

/* ---------- 折叠态样式 ---------- */
.sidebar.collapsed .brand-text,
.sidebar.collapsed .nav-group-title,
.sidebar.collapsed .nav-label,
.sidebar.collapsed .nav-badge,
.sidebar.collapsed .footer-text {
  display: none;
}

.sidebar.collapsed .nav-item {
  justify-content: center;
  padding: 0;
}

.sidebar.collapsed .nav-icon {
  width: 20px;
  height: 20px;
}

.sidebar.collapsed .nav-group + .nav-group {
  margin-top: 12px;
}

.sidebar.collapsed .sidebar-footer {
  justify-content: center;
  padding: 14px 10px;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: #22c55e;
  box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.16);
}

.main {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  height: 60px;
  flex-shrink: 0;
  padding: 0 24px;
  background-color: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
}

.topbar-title {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.3;
}

.breadcrumb {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--color-text-3);
}

.breadcrumb .separator {
  color: var(--color-border-strong);
}

.breadcrumb .current {
  color: var(--color-text-2);
}

.topbar-right {
  display: flex;
  align-items: center;
  gap: 14px;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  width: 240px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: 17px;
  background-color: var(--color-surface-soft);
  color: var(--color-text-3);
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease;
}

.search-box:focus-within {
  border-color: var(--color-primary);
  background-color: var(--color-surface);
}

.search-box svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.search-box input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-size: 13px;
  outline: none;
}

.search-box input::placeholder {
  color: var(--color-text-3);
}

.icon-btn {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-sm);
  color: var(--color-text-2);
  transition:
    background-color 0.18s ease,
    color 0.18s ease;
}

.icon-btn:hover {
  background-color: var(--color-surface-soft);
  color: var(--color-primary);
}

.icon-btn svg {
  width: 19px;
  height: 19px;
}

.badge-dot {
  position: absolute;
  top: 6px;
  right: 7px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--color-danger);
}

.user-chip {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 14px;
  border-left: 1px solid var(--color-border);
}

.avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: linear-gradient(135deg, #3b82f6, #6366f1);
  font-size: 13px;
  font-weight: 600;
  color: #fff;
}

.user-info {
  display: flex;
  flex-direction: column;
  line-height: 1.3;
}

.user-info strong {
  font-size: 13px;
  font-weight: 600;
}

.customer-name {
  max-width: 200px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.license-sub {
  font-size: 11px;
}

.user-info span {
  font-size: 11px;
  color: var(--color-text-3);
}

.user-chip.clickable {
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.user-chip.clickable:hover {
  background-color: rgba(59, 130, 246, 0.08);
  border-radius: 6px;
}
.user-chip.clickable:active {
  background-color: rgba(59, 130, 246, 0.14);
}

/* ---------- 更新授权对话框 ---------- */
.license-dialog {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  border: none;
  padding: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-1);
}
.license-dialog::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
.license-dialog__body {
  width: 480px;
  max-width: 92vw;
  max-height: 90vh;
  background: var(--color-bg-1, #ffffff);
  border-radius: 12px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.25);
  padding: 24px 28px 22px;
  overflow-y: auto;
}
.license-dialog__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.license-dialog__header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.license-dialog__close {
  border: none;
  background: transparent;
  font-size: 18px;
  color: var(--color-text-3);
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 6px;
}
.license-dialog__close:hover {
  background: var(--color-bg-2, #f3f4f6);
  color: var(--color-text-1);
}
.license-info {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.license-info__row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  font-size: 13px;
}
.license-info__label {
  flex-shrink: 0;
  width: 88px;
  color: var(--color-text-3);
}
.license-info__value {
  flex: 1;
  color: var(--color-text-1);
  word-break: break-all;
}
.license-info__value.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
}
.license-dialog__divider {
  border: none;
  border-top: 1px solid var(--color-border);
  margin: 18px 0 14px;
}
.license-update h4 {
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 600;
}
.license-update__file {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}
.license-update__input {
  flex: 1;
  padding: 7px 10px;
  font-size: 13px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-bg-2, #f9fafb);
  color: var(--color-text-2);
  outline: none;
}
.license-update__input:focus {
  border-color: #3b82f6;
}
.license-update__browse {
  padding: 7px 14px;
  font-size: 13px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-bg-2, #f3f4f6);
  color: var(--color-text-1);
  cursor: pointer;
  white-space: nowrap;
}
.license-update__browse:hover:not(:disabled) {
  background: var(--color-bg-3, #e5e7eb);
}
.license-update__browse:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.license-update__install {
  width: 100%;
  padding: 9px 16px;
  font-size: 14px;
  font-weight: 500;
  border: none;
  border-radius: 6px;
  background: linear-gradient(135deg, #3b82f6, #6366f1);
  color: #fff;
  cursor: pointer;
  transition: opacity 0.15s;
}
.license-update__install:hover:not(:disabled) {
  opacity: 0.92;
}
.license-update__install:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.license-update__msg {
  margin-top: 10px;
  padding: 9px 12px;
  font-size: 12.5px;
  border-radius: 6px;
  line-height: 1.5;
}
.license-update__msg.ok {
  background: rgba(34, 197, 94, 0.1);
  color: #166534;
  border: 1px solid rgba(34, 197, 94, 0.25);
}
.license-update__msg.err {
  background: rgba(239, 68, 68, 0.08);
  color: #991b1b;
  border: 1px solid rgba(239, 68, 68, 0.25);
}
@media (prefers-color-scheme: dark) {
  .license-update__msg.ok {
    background: rgba(34, 197, 94, 0.15);
    color: #86efac;
  }
  .license-update__msg.err {
    background: rgba(239, 68, 68, 0.15);
    color: #fca5a5;
  }
}

.tabbar {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 42px;
  flex-shrink: 0;
  padding: 8px 16px 0;
  background-color: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
  overflow-x: auto;
  overflow-y: hidden;
}

.tabbar::-webkit-scrollbar {
  height: 4px;
}

.tab-item {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
  max-width: 220px;
  height: 33px;
  padding: 0 28px 0 14px;
  border: 1px solid var(--color-border);
  border-bottom-color: transparent;
  border-radius: 8px 8px 0 0;
  background-color: var(--color-surface-soft);
  font-size: 13px;
  color: var(--color-text-2);
  cursor: pointer;
  user-select: none;
  transition:
    color 0.18s ease,
    background-color 0.18s ease;
}

.tab-item:hover {
  color: var(--color-primary);
}

.tab-item.active {
  background-color: var(--color-surface);
  color: var(--color-primary);
  font-weight: 500;
  box-shadow: inset 0 2px 0 var(--color-primary);
}

.tab-label {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tab-close {
  position: absolute;
  top: 3px;
  right: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  color: var(--color-text-3);
  opacity: 0.55;
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    opacity 0.15s ease;
}

.tab-close svg {
  width: 9px;
  height: 9px;
}

.tab-close:hover {
  background-color: var(--color-surface-soft);
  color: var(--color-danger);
  opacity: 1;
}

.tab-item.active .tab-close {
  opacity: 0.85;
}

.content {
  flex: 1;
  padding: 16px;
  overflow-y: auto;
}

@media (max-width: 1080px) {
  .search-box {
    width: 180px;
  }
}

@media (max-width: 900px) {
  .sidebar {
    width: 68px;
  }

  .brand {
    justify-content: center;
    padding: 0;
  }

  .brand-text,
  .nav-group-title,
  .nav-label,
  .nav-badge,
  .sidebar-footer span:last-child,
  .user-info {
    display: none;
  }

  .nav-item {
    justify-content: center;
    padding: 0;
  }

  .sidebar-footer {
    justify-content: center;
  }

  .search-box {
    display: none;
  }
}
</style>