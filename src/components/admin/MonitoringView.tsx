import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import {
  Activity,
  Award,
  BarChart3,
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Filter,
  Layers,
  MapPin,
  Package,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import * as XLSX from 'xlsx';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getLocalizedProductTypeName } from '../../lib/productTypes';
import {
  createProductsByIdMap,
  formatLocalDateISO,
  getLocalizedProductName,
  getSubmissionStatusClass,
  getSubmissionStatusLabel,
  getTodayDateStr,
  resolveSubmissionItemProductName,
} from '../../lib/utils';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import type {
  Brand,
  City,
  GlobalSettings,
  Product,
  Representative,
  Submission,
  SubmissionStatus,
} from '../../types/domain';

interface MonitoringViewProps {
  brands: Brand[];
  products: Product[];
  cities: City[];
  representatives: Representative[];
  settings: GlobalSettings | null;
}

type PeriodMode = 'week' | 'month' | 'year' | 'custom';
type TrendMetric = 'units' | 'orders';
type ProductsListMode = 'top' | 'zero';

const CHART_PALETTE = [
  '#0f766e',
  '#0f172a',
  '#0284c7',
  '#d97706',
  '#059669',
  '#6366f1',
  '#e11d48',
  '#7c3aed',
];

function parseDateISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function daysBetweenInclusive(fromIso: string, toIso: string): number {
  const a = parseDateISO(fromIso);
  const b = parseDateISO(toIso);
  const diff = Math.round((b.getTime() - a.getTime()) / 86_400_000);
  return Math.max(1, diff + 1);
}

function computePeriodWindows(
  mode: PeriodMode,
  anchorIso: string,
  customFrom: string,
  customTo: string
): { from: string; to: string; prevFrom: string; prevTo: string; days: number } {
  const anchor = parseDateISO(anchorIso);

  if (mode === 'week') {
    // Kurdish/Iraqi business week: Saturday (day 6) -> Friday (day 5)
    const offsetFromSaturday = (anchor.getDay() + 1) % 7;
    const start = addDays(anchor, -offsetFromSaturday);
    const end = addDays(start, 6);
    const prevStart = addDays(start, -7);
    const prevEnd = addDays(start, -1);
    return {
      from: formatLocalDateISO(start),
      to: formatLocalDateISO(end),
      prevFrom: formatLocalDateISO(prevStart),
      prevTo: formatLocalDateISO(prevEnd),
      days: 7,
    };
  }

  if (mode === 'month') {
    const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    const prevStart = new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1);
    const prevEnd = new Date(anchor.getFullYear(), anchor.getMonth(), 0);
    const from = formatLocalDateISO(start);
    const to = formatLocalDateISO(end);
    return {
      from,
      to,
      prevFrom: formatLocalDateISO(prevStart),
      prevTo: formatLocalDateISO(prevEnd),
      days: daysBetweenInclusive(from, to),
    };
  }

  if (mode === 'year') {
    const y = anchor.getFullYear();
    const from = `${y}-01-01`;
    const to = `${y}-12-31`;
    return {
      from,
      to,
      prevFrom: `${y - 1}-01-01`,
      prevTo: `${y - 1}-12-31`,
      days: daysBetweenInclusive(from, to),
    };
  }

  const from = customFrom <= customTo ? customFrom : customTo;
  const to = customFrom <= customTo ? customTo : customFrom;
  const days = daysBetweenInclusive(from, to);
  const startDate = parseDateISO(from);
  const prevEnd = addDays(startDate, -1);
  const prevStart = addDays(startDate, -days);
  return {
    from,
    to,
    prevFrom: formatLocalDateISO(prevStart),
    prevTo: formatLocalDateISO(prevEnd),
    days,
  };
}

function shiftAnchor(mode: PeriodMode, anchorIso: string, dir: -1 | 1): string {
  const d = parseDateISO(anchorIso);
  if (mode === 'week') return formatLocalDateISO(addDays(d, dir * 7));
  if (mode === 'month') return formatLocalDateISO(new Date(d.getFullYear(), d.getMonth() + dir, 1));
  if (mode === 'year') return formatLocalDateISO(new Date(d.getFullYear() + dir, 0, 1));
  return anchorIso;
}

function calcGrowthPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return Math.round(((current - previous) / previous) * 100);
}

function truncateLabel(text: string, maxLen = 20): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

export function MonitoringView({
  brands,
  products,
  cities,
  representatives,
  settings,
}: MonitoringViewProps) {
  const { language, locale, t } = useLanguage();
  const { showToast } = useToast();

  const [periodMode, setPeriodMode] = useState<PeriodMode>('month');
  const [anchorDate, setAnchorDate] = useState<string>(() => getTodayDateStr());
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const today = new Date();
    return formatLocalDateISO(addDays(today, -29));
  });
  const [customTo, setCustomTo] = useState<string>(() => getTodayDateStr());

  const [selectedBrandId, setSelectedBrandId] = useState<string>('all');
  const [selectedCityId, setSelectedCityId] = useState<string>('all');
  const [selectedRepId, setSelectedRepId] = useState<string>('all');

  const [trendMetric, setTrendMetric] = useState<TrendMetric>('units');
  const [productsMode, setProductsMode] = useState<ProductsListMode>('top');

  const [rawCurrentSubs, setRawCurrentSubs] = useState<Submission[]>([]);
  const [rawPrevSubs, setRawPrevSubs] = useState<Submission[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const windowRange = useMemo(
    () => computePeriodWindows(periodMode, anchorDate, customFrom, customTo),
    [periodMode, anchorDate, customFrom, customTo]
  );

  const fetchWindowData = useCallback(async () => {
    setLoading(true);
    try {
      const currentQuery = query(
        collection(db, 'submissions'),
        where('workingDate', '>=', windowRange.from),
        where('workingDate', '<=', windowRange.to),
        orderBy('workingDate', 'desc'),
        limit(2500)
      );

      const prevQuery = query(
        collection(db, 'submissions'),
        where('workingDate', '>=', windowRange.prevFrom),
        where('workingDate', '<=', windowRange.prevTo),
        orderBy('workingDate', 'desc'),
        limit(2500)
      );

      const [currSnap, prevSnap] = await Promise.all([
        getDocs(currentQuery),
        getDocs(prevQuery),
      ]);

      setRawCurrentSubs(
        currSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
      );
      setRawPrevSubs(
        prevSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'submissions');
    } finally {
      setLoading(false);
    }
  }, [windowRange.from, windowRange.to, windowRange.prevFrom, windowRange.prevTo]);

  useEffect(() => {
    void fetchWindowData();
  }, [fetchWindowData, refreshTick]);

  const productsById = useMemo(() => createProductsByIdMap(products), [products]);
  const brandsById = useMemo(() => new Map(brands.map((b) => [b.id, b])), [brands]);
  const repsByUid = useMemo(() => new Map(representatives.map((r) => [r.uid, r])), [representatives]);

  const applyFilters = useCallback(
    (subs: Submission[]): Submission[] => {
      const result: Submission[] = [];
      for (const sub of subs) {
        if (selectedRepId !== 'all' && sub.repId !== selectedRepId) continue;
        if (selectedCityId !== 'all' && sub.cityId !== selectedCityId) continue;

        if (selectedBrandId === 'all') {
          result.push(sub);
        } else {
          const matchingItems = sub.items.filter(
            (item) => item.brandId === selectedBrandId && item.quantity > 0
          );
          if (matchingItems.length === 0) continue;
          const totalQuantity = matchingItems.reduce((sum, item) => sum + item.quantity, 0);
          result.push({
            ...sub,
            items: matchingItems,
            itemCount: matchingItems.length,
            totalQuantity,
          });
        }
      }
      return result;
    },
    [selectedBrandId, selectedCityId, selectedRepId]
  );

  const filteredSubs = useMemo(() => applyFilters(rawCurrentSubs), [rawCurrentSubs, applyFilters]);
  const filteredPrevSubs = useMemo(() => applyFilters(rawPrevSubs), [rawPrevSubs, applyFilters]);

  const hasActiveFilters =
    selectedBrandId !== 'all' || selectedCityId !== 'all' || selectedRepId !== 'all';

  // Core analytics aggregation
  const analytics = useMemo(() => {
    let totalUnits = 0;
    const totalOrders = filteredSubs.length;
    const prevUnits = filteredPrevSubs.reduce((sum, s) => sum + s.totalQuantity, 0);
    const prevOrders = filteredPrevSubs.length;

    const productMap = new Map<
      string,
      {
        productId: string;
        name: string;
        brandName: string;
        productType: string;
        unit: string;
        totalQuantity: number;
        orderCount: number;
        repIds: Set<string>;
      }
    >();

    const repMap = new Map<
      string,
      {
        repId: string;
        repName: string;
        repUsername: string;
        orderCount: number;
        activeDates: Set<string>;
        totalQuantity: number;
        distinctProducts: Set<string>;
        cityCounts: Map<string, number>;
        lastDate: string;
      }
    >();

    const brandMap = new Map<
      string,
      { brandId: string; brandName: string; totalQuantity: number; productIds: Set<string> }
    >();

    const cityMap = new Map<
      string,
      { cityKey: string; cityName: string; totalQuantity: number; orderCount: number }
    >();

    const typeMap = new Map<string, { typeName: string; totalQuantity: number; orderLines: number }>();

    const statusCounts: Record<SubmissionStatus, number> = {
      submitted: 0,
      updated: 0,
      approved: 0,
      locked: 0,
    };

    // Weekday order: Sat(6), Sun(0), Mon(1), Tue(2), Wed(3), Thu(4), Fri(5)
    const weekdayBuckets = [
      { jsDay: 6, label: t('monitoring.daySat'), units: 0, orders: 0 },
      { jsDay: 0, label: t('monitoring.daySun'), units: 0, orders: 0 },
      { jsDay: 1, label: t('monitoring.dayMon'), units: 0, orders: 0 },
      { jsDay: 2, label: t('monitoring.dayTue'), units: 0, orders: 0 },
      { jsDay: 3, label: t('monitoring.dayWed'), units: 0, orders: 0 },
      { jsDay: 4, label: t('monitoring.dayThu'), units: 0, orders: 0 },
      { jsDay: 5, label: t('monitoring.dayFri'), units: 0, orders: 0 },
    ];
    const weekdayByJsDay = new Map(weekdayBuckets.map((w) => [w.jsDay, w]));

    const useMonthlyBuckets = periodMode === 'year' || windowRange.days > 62;
    const trendMap = new Map<string, { key: string; label: string; units: number; orders: number }>();

    if (useMonthlyBuckets) {
      const startD = parseDateISO(windowRange.from);
      const endD = parseDateISO(windowRange.to);
      let cursor = new Date(startD.getFullYear(), startD.getMonth(), 1);
      const endMonth = new Date(endD.getFullYear(), endD.getMonth(), 1);
      while (cursor <= endMonth) {
        const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
        const label =
          periodMode === 'year'
            ? `${String(cursor.getMonth() + 1).padStart(2, '0')}`
            : key;
        trendMap.set(key, { key, label, units: 0, orders: 0 });
        cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      }
    } else {
      let cursor = parseDateISO(windowRange.from);
      const endD = parseDateISO(windowRange.to);
      while (cursor <= endD) {
        const key = formatLocalDateISO(cursor);
        const label = key.slice(5); // MM-DD
        trendMap.set(key, { key, label, units: 0, orders: 0 });
        cursor = addDays(cursor, 1);
      }
    }

    for (const sub of filteredSubs) {
      totalUnits += sub.totalQuantity;
      statusCounts[sub.status] = (statusCounts[sub.status] ?? 0) + 1;

      // Trend bucket
      const bucketKey = useMonthlyBuckets ? sub.workingDate.slice(0, 7) : sub.workingDate;
      const bucket = trendMap.get(bucketKey);
      if (bucket) {
        bucket.units += sub.totalQuantity;
        bucket.orders += 1;
      }

      // Weekday bucket
      const subDateObj = parseDateISO(sub.workingDate);
      const wd = weekdayByJsDay.get(subDateObj.getDay());
      if (wd) {
        wd.units += sub.totalQuantity;
        wd.orders += 1;
      }

      // City stats
      const cityName = sub.cityName?.trim() || '—';
      const cityKey = sub.cityId || cityName;
      let cityEntry = cityMap.get(cityKey);
      if (!cityEntry) {
        cityEntry = { cityKey, cityName, totalQuantity: 0, orderCount: 0 };
        cityMap.set(cityKey, cityEntry);
      }
      cityEntry.totalQuantity += sub.totalQuantity;
      cityEntry.orderCount += 1;

      // Rep stats
      let repEntry = repMap.get(sub.repId);
      if (!repEntry) {
        const repObj = repsByUid.get(sub.repId);
        repEntry = {
          repId: sub.repId,
          repName: repObj?.fullName || sub.repName,
          repUsername: repObj?.username || sub.repUsername,
          orderCount: 0,
          activeDates: new Set<string>(),
          totalQuantity: 0,
          distinctProducts: new Set<string>(),
          cityCounts: new Map<string, number>(),
          lastDate: sub.workingDate,
        };
        repMap.set(sub.repId, repEntry);
      }
      repEntry.orderCount += 1;
      repEntry.activeDates.add(sub.workingDate);
      repEntry.totalQuantity += sub.totalQuantity;
      repEntry.cityCounts.set(cityName, (repEntry.cityCounts.get(cityName) ?? 0) + sub.totalQuantity);
      if (sub.workingDate > repEntry.lastDate) {
        repEntry.lastDate = sub.workingDate;
      }

      // Line items
      for (const item of sub.items) {
        if (!item || item.quantity <= 0) continue;
        const catalogProduct = productsById.get(item.productId);
        const localizedName = resolveSubmissionItemProductName(item, productsById, language);
        const brandName = brandsById.get(item.brandId)?.name || item.brandName;
        const productType = getLocalizedProductTypeName(
          catalogProduct?.productType,
          language,
          settings
        );

        repEntry.distinctProducts.add(item.productId);

        let pEntry = productMap.get(item.productId);
        if (!pEntry) {
          pEntry = {
            productId: item.productId,
            name: localizedName,
            brandName,
            productType,
            unit: item.unit,
            totalQuantity: 0,
            orderCount: 0,
            repIds: new Set<string>(),
          };
          productMap.set(item.productId, pEntry);
        }
        pEntry.totalQuantity += item.quantity;
        pEntry.orderCount += 1;
        pEntry.repIds.add(sub.repId);

        let bEntry = brandMap.get(item.brandId);
        if (!bEntry) {
          bEntry = {
            brandId: item.brandId,
            brandName,
            totalQuantity: 0,
            productIds: new Set<string>(),
          };
          brandMap.set(item.brandId, bEntry);
        }
        bEntry.totalQuantity += item.quantity;
        bEntry.productIds.add(item.productId);

        const typeKey = productType || t('monitoring.untypedProduct');
        let tEntry = typeMap.get(typeKey);
        if (!tEntry) {
          tEntry = { typeName: typeKey, totalQuantity: 0, orderLines: 0 };
          typeMap.set(typeKey, tEntry);
        }
        tEntry.totalQuantity += item.quantity;
        tEntry.orderLines += 1;
      }
    }

    const topProducts = Array.from(productMap.values())
      .map((p) => ({
        ...p,
        repCount: p.repIds.size,
        sharePct: totalUnits > 0 ? Math.round((p.totalQuantity / totalUnits) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalQuantity - a.totalQuantity);

    const orderedProductIds = new Set(productMap.keys());
    const zeroDemandProducts = products
      .filter((p) => {
        if (!p.isActive) return false;
        if (selectedBrandId !== 'all' && p.brandId !== selectedBrandId) return false;
        return !orderedProductIds.has(p.id);
      })
      .map((p) => ({
        id: p.id,
        name: getLocalizedProductName(p, language),
        brandName: brandsById.get(p.brandId)?.name || p.brandName,
        productType: getLocalizedProductTypeName(p.productType, language, settings),
        unit: p.unit,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, locale));

    const repLeaderboard = Array.from(repMap.values())
      .map((r) => {
        let topCity = '—';
        let topCityQty = -1;
        for (const [cName, qty] of r.cityCounts.entries()) {
          if (qty > topCityQty) {
            topCityQty = qty;
            topCity = cName;
          }
        }
        return {
          repId: r.repId,
          repName: r.repName,
          repUsername: r.repUsername,
          orderCount: r.orderCount,
          activeDays: r.activeDates.size,
          totalQuantity: r.totalQuantity,
          avgPerOrder: r.orderCount > 0 ? Math.round(r.totalQuantity / r.orderCount) : 0,
          distinctProductCount: r.distinctProducts.size,
          topCity,
          lastDate: r.lastDate,
          sharePct: totalUnits > 0 ? Math.round((r.totalQuantity / totalUnits) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.totalQuantity - a.totalQuantity);

    const activeCatalogReps = representatives.filter((r) => r.status === 'active');
    const submittedRepIds = new Set(repMap.keys());
    const inactiveReps = activeCatalogReps.filter((r) => {
      if (selectedRepId !== 'all' && r.uid !== selectedRepId) return false;
      if (selectedCityId !== 'all' && !(r.assignedCities ?? []).includes(selectedCityId)) {
        return false;
      }
      if (selectedBrandId !== 'all' && !(r.assignedBrands ?? []).includes(selectedBrandId)) {
        return false;
      }
      return !submittedRepIds.has(r.uid);
    });

    const brandList = Array.from(brandMap.values())
      .map((b) => ({
        brandId: b.brandId,
        brandName: b.brandName,
        totalQuantity: b.totalQuantity,
        productCount: b.productIds.size,
        sharePct: totalUnits > 0 ? Math.round((b.totalQuantity / totalUnits) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalQuantity - a.totalQuantity);

    const cityList = Array.from(cityMap.values())
      .map((c) => ({
        ...c,
        sharePct: totalUnits > 0 ? Math.round((c.totalQuantity / totalUnits) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalQuantity - a.totalQuantity);

    const typeList = Array.from(typeMap.values())
      .map((tp) => ({
        ...tp,
        sharePct: totalUnits > 0 ? Math.round((tp.totalQuantity / totalUnits) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalQuantity - a.totalQuantity);

    const trendSeries = Array.from(trendMap.values());
    const participationRate =
      activeCatalogReps.length > 0
        ? Math.min(100, Math.round((submittedRepIds.size / activeCatalogReps.length) * 100))
        : 0;

    return {
      totalUnits,
      totalOrders,
      avgUnitsPerOrder: totalOrders > 0 ? Math.round(totalUnits / totalOrders) : 0,
      prevUnits,
      prevOrders,
      unitsGrowthPct: calcGrowthPct(totalUnits, prevUnits),
      ordersGrowthPct: calcGrowthPct(totalOrders, prevOrders),
      activeRepCount: submittedRepIds.size,
      totalActiveCatalogReps: activeCatalogReps.length,
      participationRate,
      topProducts,
      zeroDemandProducts,
      repLeaderboard,
      inactiveReps,
      brandList,
      cityList,
      typeList,
      statusCounts,
      weekdayBuckets,
      trendSeries,
    };
  }, [
    filteredSubs,
    filteredPrevSubs,
    periodMode,
    windowRange.from,
    windowRange.to,
    windowRange.days,
    productsById,
    brandsById,
    repsByUid,
    products,
    representatives,
    selectedBrandId,
    selectedCityId,
    selectedRepId,
    language,
    locale,
    settings,
    t,
  ]);

  const handleExportExcel = () => {
    if (filteredSubs.length === 0) {
      showToast({ type: 'info', title: t('monitoring.noExportData') });
      return;
    }

    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };

    // Sheet 1: Summary
    const summaryRows = [
      {
        [t('app.status')]: t('monitoring.kpiTotalUnits'),
        [t('app.quantity')]: analytics.totalUnits,
      },
      {
        [t('app.status')]: t('monitoring.kpiTotalOrders'),
        [t('app.quantity')]: analytics.totalOrders,
      },
      {
        [t('app.status')]: t('monitoring.kpiActiveReps'),
        [t('app.quantity')]: `${analytics.activeRepCount} / ${analytics.totalActiveCatalogReps} (${analytics.participationRate}%)`,
      },
      {
        [t('app.status')]: t('monitoring.kpiTopProduct'),
        [t('app.quantity')]: analytics.topProducts[0]
          ? `${analytics.topProducts[0].name} (${analytics.topProducts[0].totalQuantity})`
          : '—',
      },
    ];
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    wsSummary['!views'] = [{ RTL: true }];
    XLSX.utils.book_append_sheet(wb, wsSummary, t('monitoring.sheetSummary').slice(0, 31));

    // Sheet 2: Top Products
    const prodRows = analytics.topProducts.map((p, idx) => ({
      [t('monitoring.colRank')]: idx + 1,
      [t('app.brand')]: p.brandName,
      [t('app.product')]: p.name,
      [t('products.typeLabel')]: p.productType || '—',
      [t('app.unit')]: p.unit,
      [t('monitoring.colTotalUnits')]: p.totalQuantity,
      [t('monitoring.colOrders')]: p.orderCount,
      [t('monitoring.colShare')]: `${p.sharePct}%`,
    }));
    const wsProducts = XLSX.utils.json_to_sheet(prodRows);
    wsProducts['!views'] = [{ RTL: true }];
    XLSX.utils.book_append_sheet(wb, wsProducts, t('monitoring.sheetTopProducts').slice(0, 31));

    // Sheet 3: Rep Activity
    const repRows = analytics.repLeaderboard.map((r, idx) => ({
      [t('monitoring.colRank')]: idx + 1,
      [t('app.rep')]: r.repName,
      [t('monitoring.colActiveDays')]: r.activeDays,
      [t('monitoring.colOrders')]: r.orderCount,
      [t('monitoring.colTotalUnits')]: r.totalQuantity,
      [t('monitoring.colAvgOrder')]: r.avgPerOrder,
      [t('monitoring.colDistinctProducts')]: r.distinctProductCount,
      [t('monitoring.colTopCity')]: r.topCity,
      [t('monitoring.colLastOrder')]: r.lastDate,
      [t('monitoring.colShare')]: `${r.sharePct}%`,
    }));
    const wsReps = XLSX.utils.json_to_sheet(repRows);
    wsReps['!views'] = [{ RTL: true }];
    XLSX.utils.book_append_sheet(wb, wsReps, t('monitoring.sheetRepActivity').slice(0, 31));

    // Sheet 4: Cities
    const cityRows = analytics.cityList.map((c, idx) => ({
      [t('monitoring.colRank')]: idx + 1,
      [t('app.city')]: c.cityName,
      [t('monitoring.colOrders')]: c.orderCount,
      [t('monitoring.colTotalUnits')]: c.totalQuantity,
      [t('monitoring.colShare')]: `${c.sharePct}%`,
    }));
    const wsCities = XLSX.utils.json_to_sheet(cityRows);
    wsCities['!views'] = [{ RTL: true }];
    XLSX.utils.book_append_sheet(wb, wsCities, t('monitoring.sheetCities').slice(0, 31));

    const safeCompany = (settings?.companyName || 'Shahriyar').replace(/\s+/g, '_');
    XLSX.writeFile(wb, `${safeCompany}_Monitoring_${windowRange.from}_to_${windowRange.to}.xlsx`);
    showToast({ type: 'success', title: t('monitoring.excelDownloaded') });
  };

  const topProductsChartData = useMemo(
    () =>
      analytics.topProducts.slice(0, 10).map((p) => ({
        name: truncateLabel(p.name, 22),
        fullName: p.name,
        brandName: p.brandName,
        quantity: p.totalQuantity,
      })),
    [analytics.topProducts]
  );

  const repChartData = useMemo(
    () =>
      analytics.repLeaderboard.slice(0, 10).map((r) => ({
        name: truncateLabel(r.repName, 16),
        fullName: r.repName,
        quantity: r.totalQuantity,
        orders: r.orderCount,
      })),
    [analytics.repLeaderboard]
  );

  const cityChartData = useMemo(
    () =>
      analytics.cityList.slice(0, 8).map((c) => ({
        name: truncateLabel(c.cityName, 16),
        fullName: c.cityName,
        quantity: c.totalQuantity,
        orders: c.orderCount,
      })),
    [analytics.cityList]
  );

  const topProduct = analytics.topProducts[0] ?? null;
  const topRep = analytics.repLeaderboard[0] ?? null;
  const topCity = analytics.cityList[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Control Header & Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-teal-50 p-2.5 text-teal-700 shrink-0">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                {t('monitoring.title')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">{t('monitoring.subtitle')}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRefreshTick((n) => n + 1)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t('monitoring.refresh')}</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>{t('monitoring.exportExcel')}</span>
            </button>
          </div>
        </div>

        {/* Period Switcher + Date Navigator */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'week', label: t('monitoring.periodWeek') },
                  { id: 'month', label: t('monitoring.periodMonth') },
                  { id: 'year', label: t('monitoring.periodYear') },
                  { id: 'custom', label: t('monitoring.periodCustom') },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPeriodMode(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    periodMode === item.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {periodMode !== 'custom' ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAnchorDate((d) => shiftAnchor(periodMode, d, -1))}
                  title={t('monitoring.prevPeriod')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{t('monitoring.prevPeriod')}</span>
                </button>

                {periodMode === 'month' ? (
                  <input
                    type="month"
                    dir="ltr"
                    value={anchorDate.slice(0, 7)}
                    onChange={(e) => e.target.value && setAnchorDate(`${e.target.value}-01`)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                  />
                ) : periodMode === 'year' ? (
                  <select
                    dir="ltr"
                    value={anchorDate.slice(0, 4)}
                    onChange={(e) => setAnchorDate(`${e.target.value}-01-01`)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono-num font-semibold"
                  >
                    {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 3 + i).map(
                      (yr) => (
                        <option key={yr} value={String(yr)}>
                          {yr}
                        </option>
                      )
                    )}
                  </select>
                ) : (
                  <input
                    type="date"
                    dir="ltr"
                    value={anchorDate}
                    onChange={(e) => e.target.value && setAnchorDate(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                  />
                )}

                <button
                  type="button"
                  onClick={() => setAnchorDate((d) => shiftAnchor(periodMode, d, 1))}
                  title={t('monitoring.nextPeriod')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <span className="hidden sm:inline">{t('monitoring.nextPeriod')}</span>
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setAnchorDate(getTodayDateStr())}
                  className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                >
                  {t('monitoring.todayPeriod')}
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Calendar className="h-4 w-4 text-slate-400" />
                <input
                  type="date"
                  dir="ltr"
                  value={customFrom}
                  onChange={(e) => e.target.value && setCustomFrom(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-num"
                />
                <span className="text-slate-400">—</span>
                <input
                  type="date"
                  dir="ltr"
                  value={customTo}
                  onChange={(e) => e.target.value && setCustomTo(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-num"
                />
              </div>
            )}
          </div>

          <div className="text-xs text-slate-500 font-mono-num">
            {t('monitoring.rangeCaption', {
              from: windowRange.from,
              to: windowRange.to,
              days: windowRange.days,
            })}
          </div>
        </div>

        {/* Drill-down Filters */}
        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Filter className="h-3.5 w-3.5" />
          </div>

          <select
            value={selectedBrandId}
            onChange={(e) => setSelectedBrandId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-slate-400 focus:bg-white focus:outline-none"
          >
            <option value="all">{t('monitoring.filterAllBrands')}</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={selectedCityId}
            onChange={(e) => setSelectedCityId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-slate-400 focus:bg-white focus:outline-none"
          >
            <option value="all">{t('monitoring.filterAllCities')}</option>
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={selectedRepId}
            onChange={(e) => setSelectedRepId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-slate-400 focus:bg-white focus:outline-none"
          >
            <option value="all">{t('monitoring.filterAllReps')}</option>
            {representatives.map((r) => (
              <option key={r.uid} value={r.uid}>
                {r.fullName}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSelectedBrandId('all');
                setSelectedCityId('all');
                setSelectedRepId('all');
              }}
              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
            >
              {t('monitoring.resetFilters')}
            </button>
          )}
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-28 rounded-xl border border-slate-200 bg-white p-4 animate-pulse"
              >
                <div className="h-3 w-24 rounded bg-slate-200" />
                <div className="mt-4 h-7 w-20 rounded bg-slate-200" />
                <div className="mt-3 h-3 w-32 rounded bg-slate-100" />
              </div>
            ))}
          </div>
          <div className="h-72 rounded-xl border border-slate-200 bg-white p-6 animate-pulse" />
        </div>
      ) : (
        <>
          {/* KPI Summary Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
            {/* Total Units */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">
                  {t('monitoring.kpiTotalUnits')}
                </span>
                <Package className="h-4 w-4 text-teal-600" />
              </div>
              <p className="text-2xl font-bold font-mono-num text-slate-900">
                {analytics.totalUnits.toLocaleString(locale)}
              </p>
              <div className="flex items-center gap-1.5 text-[11px]">
                {analytics.unitsGrowthPct !== null ? (
                  <>
                    <span
                      className={`inline-flex items-center gap-0.5 font-mono-num font-bold ${
                        analytics.unitsGrowthPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {analytics.unitsGrowthPct >= 0 ? (
                        <TrendingUp className="h-3 w-3" />
                      ) : (
                        <TrendingDown className="h-3 w-3" />
                      )}
                      {analytics.unitsGrowthPct > 0 ? '+' : ''}
                      {analytics.unitsGrowthPct}%
                    </span>
                    <span className="text-slate-500 truncate">{t('monitoring.vsPrevPeriod')}</span>
                  </>
                ) : (
                  <span className="text-slate-400">{t('monitoring.noPrevData')}</span>
                )}
              </div>
            </div>

            {/* Total Orders */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">
                  {t('monitoring.kpiTotalOrders')}
                </span>
                <BarChart3 className="h-4 w-4 text-slate-600" />
              </div>
              <p className="text-2xl font-bold font-mono-num text-slate-900">
                {analytics.totalOrders.toLocaleString(locale)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono-num">
                {t('monitoring.kpiAvgPerOrder', {
                  avg: analytics.avgUnitsPerOrder.toLocaleString(locale),
                })}
              </p>
            </div>

            {/* Active Reps Participation */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">
                  {t('monitoring.kpiActiveReps')}
                </span>
                <Users className="h-4 w-4 text-sky-600" />
              </div>
              <p className="text-2xl font-bold font-mono-num text-slate-900">
                {analytics.activeRepCount}{' '}
                <span className="text-sm font-medium text-slate-400">
                  / {analytics.totalActiveCatalogReps}
                </span>
              </p>
              <p className="text-[11px] text-slate-500">
                {t('monitoring.kpiParticipation', {
                  rate: analytics.participationRate,
                  total: analytics.totalActiveCatalogReps,
                })}
              </p>
            </div>

            {/* Top Product */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">
                  {t('monitoring.kpiTopProduct')}
                </span>
                <Award className="h-4 w-4 text-amber-600" />
              </div>
              <p className="text-sm font-bold text-slate-900 line-clamp-2 min-h-[2.25rem]">
                {topProduct ? topProduct.name : '—'}
              </p>
              <p className="text-[11px] text-teal-700 font-mono-num font-semibold">
                {topProduct
                  ? `${topProduct.totalQuantity.toLocaleString(locale)} ${t('monitoring.unitsSuffix')} (${topProduct.sharePct}%)`
                  : '—'}
              </p>
            </div>

            {/* Top Rep & City */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">
                  {t('monitoring.kpiTopRepCity')}
                </span>
                <UserCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="text-sm font-bold text-slate-900 truncate">
                {topRep ? topRep.repName : '—'}
              </p>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span className="truncate font-medium text-teal-800">
                  {topCity ? topCity.cityName : '—'}
                </span>
                {topRep && (
                  <span className="font-mono-num font-bold text-slate-800 shrink-0">
                    {topRep.totalQuantity.toLocaleString(locale)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {filteredSubs.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center space-y-2">
              <BarChart3 className="h-8 w-8 mx-auto text-slate-300" />
              <p className="text-sm font-bold text-slate-800">{t('monitoring.emptyStateTitle')}</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {t('monitoring.emptyStateDesc')}
              </p>
            </div>
          ) : (
            <>
              {/* 1. Demand Trend Over Time (Full-width Area Chart) */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm font-bold text-slate-900">{t('monitoring.trendTitle')}</h3>
                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setTrendMetric('units')}
                      className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                        trendMetric === 'units'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {t('monitoring.trendMetricUnits')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTrendMetric('orders')}
                      className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                        trendMetric === 'orders'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {t('monitoring.trendMetricOrders')}
                    </button>
                  </div>
                </div>

                <div dir="ltr" className="w-full h-64 sm:h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={analytics.trendSeries}
                      margin={{ top: 10, right: 14, left: 0, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="shahriyarTrendFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0f766e" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#0f766e" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        tickLine={false}
                        axisLine={{ stroke: '#cbd5e1' }}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        tickLine={false}
                        axisLine={false}
                        width={46}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0].payload as {
                            key: string;
                            units: number;
                            orders: number;
                          };
                          return (
                            <div
                              dir="rtl"
                              className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs space-y-1"
                            >
                              <p className="font-mono-num font-bold text-slate-900">{row.key}</p>
                              <p className="text-teal-800 font-semibold font-mono-num">
                                {t('monitoring.trendMetricUnits')}: {row.units.toLocaleString(locale)}
                              </p>
                              <p className="text-slate-600 font-mono-num">
                                {t('monitoring.trendMetricOrders')}: {row.orders.toLocaleString(locale)}
                              </p>
                            </div>
                          );
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey={trendMetric}
                        stroke="#0f766e"
                        strokeWidth={2.25}
                        fill="url(#shahriyarTrendFill)"
                        activeDot={{ r: 5, fill: '#0f766e', stroke: '#ffffff', strokeWidth: 2 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* 2. Most Requested Products (Chart + Ranked Breakdown / Zero-Demand Toggle) */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Package className="h-4 w-4 text-teal-700" />
                    <h3 className="text-sm font-bold text-slate-900">
                      {t('monitoring.topProductsTitle')}
                    </h3>
                  </div>

                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setProductsMode('top')}
                      className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                        productsMode === 'top'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {t('monitoring.topProductsModeTop')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setProductsMode('zero')}
                      className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                        productsMode === 'zero'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {t('monitoring.topProductsModeZero', {
                        count: analytics.zeroDemandProducts.length,
                      })}
                    </button>
                  </div>
                </div>

                {productsMode === 'top' ? (
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                    <div dir="ltr" className="xl:col-span-6 w-full h-80">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={topProductsChartData}
                          layout="vertical"
                          margin={{ top: 4, right: 18, left: 8, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                          <XAxis
                            type="number"
                            tick={{ fontSize: 11, fill: '#64748b' }}
                            tickLine={false}
                            axisLine={{ stroke: '#cbd5e1' }}
                          />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={130}
                            tick={{ fontSize: 11, fill: '#1e293b' }}
                            tickLine={false}
                            axisLine={false}
                          />
                          <Tooltip
                            content={({ active, payload }) => {
                              if (!active || !payload || payload.length === 0) return null;
                              const row = payload[0].payload as {
                                fullName: string;
                                brandName: string;
                                quantity: number;
                              };
                              return (
                                <div
                                  dir="rtl"
                                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs space-y-0.5"
                                >
                                  <p className="font-bold text-slate-900">{row.fullName}</p>
                                  <p className="text-slate-500">{row.brandName}</p>
                                  <p className="text-teal-700 font-mono-num font-bold">
                                    {row.quantity.toLocaleString(locale)} {t('monitoring.unitsSuffix')}
                                  </p>
                                </div>
                              );
                            }}
                          />
                          <Bar dataKey="quantity" radius={[0, 6, 6, 0]} maxBarSize={22}>
                            {topProductsChartData.map((_, idx) => (
                              <Cell
                                key={idx}
                                fill={idx === 0 ? '#0f766e' : idx < 3 ? '#0d9488' : '#334155'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="xl:col-span-6 overflow-x-auto">
                      <table className="w-full text-right border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                            <th className="py-2 px-2">{t('monitoring.colRank')}</th>
                            <th className="py-2 px-2">{t('app.product')}</th>
                            <th className="py-2 px-2">{t('app.brand')}</th>
                            <th className="py-2 px-2">{t('monitoring.colOrders')}</th>
                            <th className="py-2 px-2 text-left">{t('monitoring.colTotalUnits')}</th>
                            <th className="py-2 px-2 text-left">{t('monitoring.topProductsShare')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {analytics.topProducts.slice(0, 12).map((p, idx) => (
                            <tr key={p.productId} className="hover:bg-slate-50">
                              <td className="py-2 px-2 font-mono-num font-bold text-slate-400">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-2 font-semibold text-slate-900">
                                <span>{p.name}</span>
                                {p.productType && (
                                  <span className="ms-1.5 text-[10px] font-medium text-teal-700">
                                    ({p.productType})
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-2 text-slate-600">{p.brandName}</td>
                              <td className="py-2 px-2 font-mono-num text-slate-700">
                                {p.orderCount}
                              </td>
                              <td className="py-2 px-2 text-left font-mono-num font-bold text-slate-900">
                                {p.totalQuantity.toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-2 text-left font-mono-num text-teal-700 font-semibold">
                                {p.sharePct}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : analytics.zeroDemandProducts.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    {t('monitoring.zeroDemandEmpty')}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-80 overflow-y-auto">
                    {analytics.zeroDemandProducts.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs space-y-0.5"
                      >
                        <p className="font-semibold text-slate-900 truncate">{p.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {p.brandName}
                          {p.productType ? ` · ${p.productType}` : ''} · {p.unit}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. Representative Activity Chart & Performance Table */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-sky-700" />
                  <h3 className="text-sm font-bold text-slate-900">
                    {t('monitoring.repActivityTitle')}
                  </h3>
                </div>

                {repChartData.length > 0 && (
                  <div dir="ltr" className="w-full h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={repChartData}
                        margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="name"
                          tick={{ fontSize: 11, fill: '#334155' }}
                          tickLine={false}
                          axisLine={{ stroke: '#cbd5e1' }}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickLine={false}
                          axisLine={false}
                          width={46}
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload || payload.length === 0) return null;
                            const row = payload[0].payload as {
                              fullName: string;
                              quantity: number;
                              orders: number;
                            };
                            return (
                              <div
                                dir="rtl"
                                className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs space-y-0.5"
                              >
                                <p className="font-bold text-slate-900">{row.fullName}</p>
                                <p className="text-teal-700 font-mono-num font-bold">
                                  {t('monitoring.colTotalUnits')}: {row.quantity.toLocaleString(locale)}
                                </p>
                                <p className="text-slate-600 font-mono-num">
                                  {t('monitoring.colOrders')}: {row.orders}
                                </p>
                              </div>
                            );
                          }}
                        />
                        <Bar dataKey="quantity" fill="#0f172a" radius={[6, 6, 0, 0]} maxBarSize={42} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600 font-semibold">
                        <th className="py-2.5 px-3">{t('monitoring.colRank')}</th>
                        <th className="py-2.5 px-3">{t('app.rep')}</th>
                        <th className="py-2.5 px-3">{t('monitoring.colActiveDays')}</th>
                        <th className="py-2.5 px-3">{t('monitoring.colOrders')}</th>
                        <th className="py-2.5 px-3">{t('monitoring.colTotalUnits')}</th>
                        <th className="py-2.5 px-3">{t('monitoring.colAvgOrder')}</th>
                        <th className="py-2.5 px-3">{t('monitoring.colDistinctProducts')}</th>
                        <th className="py-2.5 px-3">{t('monitoring.colTopCity')}</th>
                        <th className="py-2.5 px-3">{t('monitoring.colLastOrder')}</th>
                        <th className="py-2.5 px-3 w-32">{t('monitoring.colShare')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {analytics.repLeaderboard.map((r, idx) => (
                        <tr key={r.repId} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-mono-num font-bold text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-semibold text-slate-900">{r.repName}</p>
                            <p className="text-[11px] text-slate-400 font-mono-num" dir="ltr">
                              @{r.repUsername}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-800">
                            {r.activeDays}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-800">
                            {r.orderCount}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num font-bold text-slate-950">
                            {r.totalQuantity.toLocaleString(locale)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-700">
                            {r.avgPerOrder.toLocaleString(locale)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-700">
                            {r.distinctProductCount}
                          </td>
                          <td className="py-2.5 px-3 text-teal-800 font-medium">{r.topCity}</td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-500">{r.lastDate}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-teal-600"
                                  style={{ width: `${Math.min(100, r.sharePct)}%` }}
                                />
                              </div>
                              <span className="font-mono-num font-semibold text-slate-700 w-10 text-left">
                                {r.sharePct}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {analytics.inactiveReps.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <UserX className="h-4 w-4 text-amber-700 shrink-0" />
                      <span>
                        {t('monitoring.inactiveRepsTitle', {
                          count: analytics.inactiveReps.length,
                        })}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {analytics.inactiveReps.map((rep) => (
                        <span
                          key={rep.uid}
                          className="rounded-md border border-amber-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                        >
                          {rep.fullName}
                          <span className="text-slate-400 font-mono-num ms-1">
                            (@{rep.username})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 4. Brand Distribution & City Demand (Side-by-Side) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Brand Donut Chart */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-teal-700" />
                    <h3 className="text-sm font-bold text-slate-900">
                      {t('monitoring.brandDistTitle')}
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                    <div dir="ltr" className="sm:col-span-5 h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={analytics.brandList}
                            dataKey="totalQuantity"
                            nameKey="brandName"
                            innerRadius={48}
                            outerRadius={78}
                            paddingAngle={2}
                          >
                            {analytics.brandList.map((entry, idx) => (
                              <Cell
                                key={entry.brandId}
                                fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            content={({ active, payload }) => {
                              if (!active || !payload || payload.length === 0) return null;
                              const row = payload[0].payload as {
                                brandName: string;
                                totalQuantity: number;
                                sharePct: number;
                              };
                              return (
                                <div
                                  dir="rtl"
                                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs"
                                >
                                  <p className="font-bold text-slate-900">{row.brandName}</p>
                                  <p className="font-mono-num text-teal-700 font-semibold">
                                    {row.totalQuantity.toLocaleString(locale)} ({row.sharePct}%)
                                  </p>
                                </div>
                              );
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="sm:col-span-7 space-y-2 max-h-56 overflow-y-auto">
                      {analytics.brandList.map((b, idx) => (
                        <div
                          key={b.brandId}
                          className="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-100 last:border-0"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                            />
                            <span className="font-semibold text-slate-900 truncate">
                              {b.brandName}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono-num">
                            <span className="font-bold text-slate-900">
                              {b.totalQuantity.toLocaleString(locale)}
                            </span>
                            <span className="text-slate-500 w-11 text-left">{b.sharePct}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* City Demand Bar Chart */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-teal-700" />
                    <h3 className="text-sm font-bold text-slate-900">
                      {t('monitoring.cityDistTitle')}
                    </h3>
                  </div>

                  <div dir="ltr" className="w-full h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={cityChartData}
                        layout="vertical"
                        margin={{ top: 4, right: 16, left: 6, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                        <XAxis
                          type="number"
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickLine={false}
                          axisLine={{ stroke: '#cbd5e1' }}
                        />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={95}
                          tick={{ fontSize: 11, fill: '#1e293b' }}
                          tickLine={false}
                          axisLine={false}
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload || payload.length === 0) return null;
                            const row = payload[0].payload as {
                              fullName: string;
                              quantity: number;
                              orders: number;
                            };
                            return (
                              <div
                                dir="rtl"
                                className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs space-y-0.5"
                              >
                                <p className="font-bold text-slate-900">{row.fullName}</p>
                                <p className="font-mono-num text-teal-700 font-bold">
                                  {row.quantity.toLocaleString(locale)} {t('monitoring.unitsSuffix')}
                                </p>
                                <p className="font-mono-num text-slate-500">
                                  {row.orders} {t('monitoring.ordersSuffix')}
                                </p>
                              </div>
                            );
                          }}
                        />
                        <Bar dataKey="quantity" fill="#0284c7" radius={[0, 6, 6, 0]} maxBarSize={20} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* 5. Weekday Pattern + Product Type & Order Status Breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Weekday Activity */}
                <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-slate-700" />
                    <h3 className="text-sm font-bold text-slate-900">
                      {t('monitoring.weekdayTitle')}
                    </h3>
                  </div>
                  <div dir="ltr" className="w-full h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={analytics.weekdayBuckets}
                        margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: '#334155' }}
                          tickLine={false}
                          axisLine={{ stroke: '#cbd5e1' }}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickLine={false}
                          axisLine={false}
                          width={44}
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload || payload.length === 0) return null;
                            const row = payload[0].payload as {
                              label: string;
                              units: number;
                              orders: number;
                            };
                            return (
                              <div
                                dir="rtl"
                                className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs space-y-0.5"
                              >
                                <p className="font-bold text-slate-900">{row.label}</p>
                                <p className="font-mono-num text-teal-700 font-bold">
                                  {row.units.toLocaleString(locale)} {t('monitoring.unitsSuffix')}
                                </p>
                                <p className="font-mono-num text-slate-500">
                                  {row.orders} {t('monitoring.ordersSuffix')}
                                </p>
                              </div>
                            );
                          }}
                        />
                        <Bar dataKey="units" fill="#0f766e" radius={[6, 6, 0, 0]} maxBarSize={36} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Product Type Breakdown */}
                <div className="lg:col-span-3 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-teal-700" />
                    <h3 className="text-sm font-bold text-slate-900">
                      {t('monitoring.productTypeTitle')}
                    </h3>
                  </div>
                  <div className="space-y-3">
                    {analytics.typeList.map((tp) => (
                      <div key={tp.typeName} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 truncate">
                            {tp.typeName}
                          </span>
                          <span className="font-mono-num font-bold text-slate-900 shrink-0">
                            {tp.totalQuantity.toLocaleString(locale)}{' '}
                            <span className="text-slate-400 font-normal">({tp.sharePct}%)</span>
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-teal-600"
                            style={{ width: `${Math.min(100, tp.sharePct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Submission Status Breakdown */}
                <div className="lg:col-span-3 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <h3 className="text-sm font-bold text-slate-900">
                    {t('monitoring.statusDistTitle')}
                  </h3>
                  <div className="space-y-2.5">
                    {(['submitted', 'updated', 'approved', 'locked'] as SubmissionStatus[]).map(
                      (st) => {
                        const count = analytics.statusCounts[st] ?? 0;
                        const pct =
                          analytics.totalOrders > 0
                            ? Math.round((count / analytics.totalOrders) * 100)
                            : 0;
                        return (
                          <div
                            key={st}
                            className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                          >
                            <span
                              className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${getSubmissionStatusClass(st)}`}
                            >
                              {getSubmissionStatusLabel(st, language)}
                            </span>
                            <span className="font-mono-num font-bold text-slate-900">
                              {count}{' '}
                              <span className="text-slate-400 font-normal">({pct}%)</span>
                            </span>
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
