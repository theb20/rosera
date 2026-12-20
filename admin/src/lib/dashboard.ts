export const DASHBOARD_PERIODS = ['today', '7d', '30d', 'month', 'custom'] as const
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number]

export interface DashboardRange {
  period: DashboardPeriod
  from: string
  to: string
  previousFrom: string
  previousTo: string
}

export interface ResolvedDashboardRange {
  period: DashboardPeriod
  range: DashboardRange
  warning: string
}

export interface DashboardMoney {
  currency: string
  amount: number
}

export interface DashboardMetrics {
  orderCount: number
  amountOrdered: DashboardMoney[]
  averageOrder: DashboardMoney[]
  paidNet: DashboardMoney[]
  newCustomers: number
  returningCustomers: number
}

export interface DashboardDay {
  date: string
  orderCount: number
  amounts: DashboardMoney[]
}

export interface DashboardStockItem {
  productId: string
  name: string
  stock: number
}

export interface DashboardReview {
  id: string
  productId: string
  productName: string
  author: string
  rating: number
  title: string
  status: 'pending' | 'published' | 'rejected'
  createdAt: string
}

export interface DashboardOrder {
  number: string
  firstName: string
  lastName: string
  placedAt: string
  total: number
  currency: string
  status: string
}

export interface DashboardBestSeller {
  productId: string
  name: string
  quantity: number
  revenue: number
  currency: string
}

export interface DashboardData {
  current: DashboardMetrics
  previous: DashboardMetrics
  series: DashboardDay[]
  statusCounts: Record<string, number>
  recentOrders: DashboardOrder[]
  bestSellers: DashboardBestSeller[]
  trackedProducts: number
  outOfStockCount: number
  lowStockCount: number
  lowStock: DashboardStockItem[]
  abandonedCartCount: number
  recentReviews: DashboardReview[]
  oldPendingCount: number
  oldPendingOrders: Array<Pick<DashboardOrder, 'number' | 'placedAt' | 'total' | 'currency'>>
}

const DAY_MS = 24 * 60 * 60 * 1000
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function dayDate(value: string): Date | null {
  if (!DAY_PATTERN.test(value)) return null
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? null : parsed
}

function dayKey(value: Date): string {
  return value.toISOString().slice(0, 10)
}

function addDays(value: Date, count: number): Date {
  return new Date(value.getTime() + count * DAY_MS)
}

function rangeBetween(
  period: DashboardPeriod,
  from: Date,
  to: Date,
  previousFrom: Date,
  previousTo: Date,
): DashboardRange {
  return {
    period,
    from: dayKey(from),
    to: dayKey(to),
    previousFrom: dayKey(previousFrom),
    previousTo: dayKey(previousTo),
  }
}

export function dashboardRange(
  period: DashboardPeriod,
  customFrom?: string,
  customTo?: string,
  now: Date = new Date(),
): DashboardRange {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const tomorrow = addDays(today, 1)

  if (period === 'today') {
    return rangeBetween(period, today, tomorrow, addDays(today, -1), today)
  }

  if (period === '7d' || period === '30d') {
    const days = period === '7d' ? 7 : 30
    const from = addDays(today, 1 - days)
    return rangeBetween(period, from, tomorrow, addDays(from, -days), from)
  }

  if (period === 'month') {
    const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    const previousMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1))
    const lastPreviousMonthDay = new Date(
      Date.UTC(previousMonth.getUTCFullYear(), previousMonth.getUTCMonth() + 1, 0),
    ).getUTCDate()
    const previousTo = new Date(
      Date.UTC(
        previousMonth.getUTCFullYear(),
        previousMonth.getUTCMonth(),
        Math.min(today.getUTCDate(), lastPreviousMonthDay) + 1,
      ),
    )
    return rangeBetween(period, from, tomorrow, previousMonth, previousTo)
  }

  const from = customFrom ? dayDate(customFrom) : null
  const inclusiveTo = customTo ? dayDate(customTo) : null
  if (!from || !inclusiveTo || inclusiveTo < from) {
    throw new RangeError('La période personnalisée doit contenir deux dates valides.')
  }
  const to = addDays(inclusiveTo, 1)
  const days = Math.round((to.getTime() - from.getTime()) / DAY_MS)
  if (days > 366) throw new RangeError('La période personnalisée ne peut pas dépasser 366 jours.')
  return rangeBetween(period, from, to, addDays(from, -days), from)
}

export function resolveDashboardRange(search: URLSearchParams, now: Date = new Date()): ResolvedDashboardRange {
  const requested = search.get('periode')
  const period = DASHBOARD_PERIODS.find((option) => option === requested)
  if (!period) {
    return {
      period: '7d',
      range: dashboardRange('7d', undefined, undefined, now),
      warning: requested ? 'Le paramètre de période de l’URL est inconnu; 7 jours sont affichés.' : '',
    }
  }
  if (period !== 'custom') {
    return { period, range: dashboardRange(period, undefined, undefined, now), warning: '' }
  }
  try {
    return {
      period,
      range: dashboardRange(period, search.get('from') ?? '', search.get('to') ?? '', now),
      warning: '',
    }
  } catch (error) {
    return {
      period: '7d',
      range: dashboardRange('7d', undefined, undefined, now),
      warning: error instanceof Error ? error.message : 'La période personnalisée de l’URL est invalide.',
    }
  }
}

export function isDashboardDay(value: string): boolean {
  return dayDate(value) !== null
}
