import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  Calendar,
  Check,
  Copy,
  FileSpreadsheet,
  FileText,
  Printer,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react';
import {
  aggregateDailyDemand,
  createProductsByIdMap,
  getSubmissionStatusLabel,
  getTodayDateStr,
  getTomorrowDateStr,
  getYesterdayDateStr,
  groupSubmissionItemsByBrand,
  matchesProductSearch,
  resolveSubmissionItemProductName,
} from '../../lib/utils';
import { exportDemandToExcel, exportReportToPdf, tryNativePrint } from '../../lib/exports';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { CityOrdersPrintGrid } from './CityOrdersPrintGrid';
import type {
  Brand,
  City,
  GlobalSettings,
  Product,
  Submission,
  SubmissionStatus,
} from '../../types/domain';

interface ReportsViewProps {
  workingDate: string;
  onChangeWorkingDate: (date: string) => void;
  brands: Brand[];
  products: Product[];
  cities?: City[];
  submissions: Submission[];
  settings: GlobalSettings | null;
}

type ReportTab = 'daily' | 'products' | 'brands' | 'reps';
type RepFilterMode = 'all' | 'selected';
type ProductSortMode = 'brand' | 'qty';

export function ReportsView({
  workingDate,
  onChangeWorkingDate,
  brands,
  products,
  cities = [],
  submissions,
  settings,
}: ReportsViewProps) {
  const { language, locale, t } = useLanguage();
  const { showToast } = useToast();
  const printRef = useRef<HTMLDivElement>(null);
  const pdfGridRef = useRef<HTMLDivElement>(null);

  const [tab, setTab] = useState<ReportTab>('daily');
  const [repFilterMode, setRepFilterMode] = useState<RepFilterMode>('all');
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [cityFilter, setCityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | SubmissionStatus>('all');
  const [productQuery, setProductQuery] = useState<string>('');
  const [productSort, setProductSort] = useState<ProductSortMode>('brand');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const yesterdayStr = getYesterdayDateStr();
  const todayStr = getTodayDateStr();
  const tomorrowStr = getTomorrowDateStr();

  // Reset rep checkbox selection back to automatic "All Representatives" when workingDate changes
  useEffect(() => {
    setRepFilterMode('all');
    setSelectedSubIds([]);
  }, [workingDate]);

  const productsById = useMemo(() => createProductsByIdMap(products), [products]);

  const cityOptions = useMemo(() => {
    const names = new Set<string>();
    cities.forEach((c) => {
      if (c.name?.trim()) names.add(c.name.trim());
    });
    submissions.forEach((s) => {
      if (s.cityName?.trim()) names.add(s.cityName.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, locale));
  }, [cities, submissions, locale]);

  // Keep selectedSubIds trimmed to submissions that still exist
  const activeSelectedIds = useMemo(() => {
    const validIds = new Set(submissions.map((s) => s.id));
    return selectedSubIds.filter((id) => validIds.has(id));
  }, [submissions, selectedSubIds]);

  const activeSelectedSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds]);

  // Pre-filter submissions by city & status (used for rep checkboxes list as well)
  const scopedSubmissions = useMemo(() => {
    return submissions.filter((s) => {
      if (cityFilter !== 'all' && (s.cityName?.trim() || '') !== cityFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      return true;
    });
  }, [submissions, cityFilter, statusFilter]);

  // Apply rep selection + item-level Brand & Product Search filters cleanly
  const filteredSubmissions = useMemo(() => {
    const byRep =
      repFilterMode === 'all'
        ? scopedSubmissions
        : scopedSubmissions.filter((s) => activeSelectedSet.has(s.id));

    const trimmedQuery = productQuery.trim();
    if (brandFilter === 'all' && !trimmedQuery) {
      return byRep;
    }

    const projected: Submission[] = [];
    for (const sub of byRep) {
      const matchedItems = sub.items.filter((item) => {
        if (brandFilter !== 'all' && item.brandId !== brandFilter) return false;
        if (trimmedQuery) {
          const catalogProd = productsById.get(item.productId);
          if (
            !matchesProductSearch(catalogProd, trimmedQuery, item.productName, item.brandName)
          ) {
            return false;
          }
        }
        return true;
      });
      if (matchedItems.length > 0) {
        projected.push({
          ...sub,
          items: matchedItems,
          itemCount: matchedItems.length,
          totalQuantity: matchedItems.reduce((sum, i) => sum + i.quantity, 0),
        });
      }
    }
    return projected;
  }, [scopedSubmissions, repFilterMode, activeSelectedSet, brandFilter, productQuery, productsById]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (brandFilter !== 'all') count++;
    if (cityFilter !== 'all') count++;
    if (statusFilter !== 'all') count++;
    if (productQuery.trim()) count++;
    if (repFilterMode === 'selected') count++;
    return count;
  }, [brandFilter, cityFilter, statusFilter, productQuery, repFilterMode]);

  const handleResetFilters = () => {
    setBrandFilter('all');
    setCityFilter('all');
    setStatusFilter('all');
    setProductQuery('');
    setRepFilterMode('all');
    setSelectedSubIds([]);
  };

  const toggleSubSelection = (subId: string) => {
    setRepFilterMode('selected');
    setSelectedSubIds((prev) =>
      prev.includes(subId) ? prev.filter((id) => id !== subId) : [...prev, subId]
    );
  };

  const handleSelectAllReps = () => {
    setRepFilterMode('selected');
    setSelectedSubIds(scopedSubmissions.map((s) => s.id));
  };

  const handleClearSelectedReps = () => {
    setRepFilterMode('selected');
    setSelectedSubIds([]);
  };

  const companyName = settings?.companyName || t('app.name');

  const aggregated = useMemo(
    () => aggregateDailyDemand(filteredSubmissions, brands, products, locale, language),
    [filteredSubmissions, brands, products, locale, language]
  );

  const sortedProductTotals = useMemo(() => {
    if (productSort === 'qty') {
      return [...aggregated.productTotals].sort(
        (a, b) =>
          b.totalQuantity - a.totalQuantity || a.productName.localeCompare(b.productName, locale)
      );
    }
    return aggregated.productTotals;
  }, [aggregated.productTotals, productSort, locale]);

  const distinctCitiesCount = useMemo(() => {
    const set = new Set<string>();
    filteredSubmissions.forEach((s) => {
      if (s.cityName?.trim()) set.add(s.cityName.trim());
    });
    return set.size;
  }, [filteredSubmissions]);

  const activeFilterSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (brandFilter !== 'all') {
      const b = brands.find((x) => x.id === brandFilter);
      if (b) parts.push(`${t('app.brand')}: ${b.name}`);
    }
    if (cityFilter !== 'all') {
      parts.push(`${t('app.city')}: ${cityFilter}`);
    }
    if (statusFilter !== 'all') {
      parts.push(`${t('app.status')}: ${getSubmissionStatusLabel(statusFilter, language)}`);
    }
    if (productQuery.trim()) {
      parts.push(`"${productQuery.trim()}"`);
    }
    return parts.join(' · ');
  }, [brandFilter, brands, cityFilter, statusFilter, productQuery, language, t]);

  const handleCopySummary = async () => {
    if (filteredSubmissions.length === 0) {
      showToast({
        type: 'info',
        title: t('reports.noDataExcelTitle'),
        description: t('reports.filteredEmptyTitle'),
      });
      return;
    }

    const lines: string[] = [
      `${companyName} — ${t('reports.sheetSubtitle')}`,
      `${t('reports.workingDateMeta')} ${workingDate}`,
      `${t('reports.totalRepsMeta', { count: filteredSubmissions.length })} | ${t('reports.grandTotalMeta', { total: aggregated.grandTotalUnits })}`,
    ];

    if (activeFilterSummaryText) {
      lines.push(activeFilterSummaryText);
    }
    lines.push('──────────────');

    if (tab === 'brands') {
      for (const b of aggregated.brandSummaries) {
        lines.push(`• ${b.brandName}: ${b.totalQuantity} (${b.productCount})`);
      }
    } else if (tab === 'reps') {
      for (const sub of filteredSubmissions) {
        lines.push(`▸ ${sub.cityName || sub.repName} (${sub.repName})`);
        const brandGroups = groupSubmissionItemsByBrand(sub.items, {
          brands,
          productsById,
          lang: language,
          locale,
        });
        for (const group of brandGroups) {
          lines.push(`  🏷️ ${group.brandName}`);
          for (const item of group.items) {
            const name = resolveSubmissionItemProductName(item, productsById, language);
            lines.push(`   - ${name}: ${item.quantity} ${item.unit}`);
          }
        }
      }
    } else {
      for (const p of sortedProductTotals) {
        lines.push(`• ${p.productName} (${p.brandName}): ${p.totalQuantity} ${p.unit}`);
      }
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      showToast({ type: 'success', title: t('reports.summaryCopiedToast') });
      setTimeout(() => setCopiedSummary(false), 2200);
    } catch {
      showToast({ type: 'error', title: t('repOrders.pdfFailedTitle') });
    }
  };

  const handleExcelExport = () => {
    if (filteredSubmissions.length === 0) {
      showToast({
        type: 'info',
        title:
          submissions.length > 0 && repFilterMode === 'selected'
            ? t('reports.noSelectedPrintTitle')
            : t('reports.noDataExcelTitle'),
        description:
          submissions.length > 0
            ? t('reports.filteredEmptyTitle')
            : t('reports.noDataExcelDesc', { date: workingDate }),
      });
      return;
    }
    exportDemandToExcel({
      workingDate,
      companyName,
      productTotals: sortedProductTotals,
      brandSummaries: aggregated.brandSummaries,
      repSummaries: aggregated.repSummaries,
      lang: language,
      productsById,
    });
    showToast({ type: 'success', title: t('reports.excelCreatedTitle') });
  };

  const handlePdfExport = async () => {
    if (!printRef.current || filteredSubmissions.length === 0) {
      showToast({
        type: 'info',
        title:
          submissions.length > 0 && repFilterMode === 'selected'
            ? t('reports.noSelectedPrintTitle')
            : t('reports.noDataPdfTitle'),
        description:
          submissions.length > 0
            ? t('reports.filteredEmptyTitle')
            : t('reports.noDataPdfDesc'),
      });
      return;
    }
    setExportingPdf(true);
    try {
      if (tab === 'reps') {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
        const target = pdfGridRef.current ?? printRef.current;
        await exportReportToPdf(target, `Shahriyar_Orders_Grid_${workingDate}.pdf`, {
          marginMm: 6,
          fitSinglePage: true,
        });
      } else {
        await exportReportToPdf(printRef.current, `Shahriyar_Demand_${workingDate}.pdf`);
      }
      showToast({ type: 'success', title: t('reports.pdfDownloadedTitle') });
    } catch (err) {
      console.error('PDF export failed:', err);
      showToast({
        type: 'error',
        title: t('repOrders.pdfFailedTitle'),
        description: t('reports.pdfFailedDesc'),
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (filteredSubmissions.length === 0) {
      showToast({
        type: 'info',
        title:
          submissions.length > 0 && repFilterMode === 'selected'
            ? t('reports.noSelectedPrintTitle')
            : t('reports.noDataPdfTitle'),
        description:
          submissions.length > 0
            ? t('reports.filteredEmptyTitle')
            : t('reports.noDataPdfDesc'),
      });
      return;
    }

    const printedNatively = await tryNativePrint();
    if (printedNatively) return;

    if (!printRef.current) return;
    setExportingPdf(true);
    try {
      if (tab === 'reps') {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
        const target = pdfGridRef.current ?? printRef.current;
        await exportReportToPdf(target, `Shahriyar_Orders_Print_${workingDate}.pdf`, {
          marginMm: 6,
          fitSinglePage: true,
        });
      } else {
        await exportReportToPdf(printRef.current, `Shahriyar_Demand_Print_${workingDate}.pdf`);
      }
      showToast({
        type: 'info',
        title: t('reports.printFallbackPdfTitle'),
        description: t('reports.printFallbackPdfDesc'),
      });
    } catch (err) {
      console.error('Print PDF fallback failed:', err);
      showToast({
        type: 'error',
        title: t('repOrders.pdfFailedTitle'),
        description: t('reports.pdfFailedDesc'),
      });
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5 print:space-y-0">
      {/* Toolbar & Multi-Dimensional Filters (Hidden during Print) */}
      <div className="no-print rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        {/* Top Row: Date + Quick Shortcuts + Export Actions */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500" />
              <label htmlFor="report-date" className="text-sm font-bold text-slate-900">
                {t('reports.dateLabel')}
              </label>
            </div>
            <input
              id="report-date"
              type="date"
              dir="ltr"
              value={workingDate}
              onChange={(e) => e.target.value && onChangeWorkingDate(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />

            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {[
                { label: t('reports.quickYesterday'), value: yesterdayStr },
                { label: t('reports.quickToday'), value: todayStr },
                { label: t('reports.quickTomorrow'), value: tomorrowStr },
              ].map((quick) => (
                <button
                  key={quick.value}
                  type="button"
                  onClick={() => onChangeWorkingDate(quick.value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    workingDate === quick.value
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {quick.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              {copiedSummary ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedSummary ? t('reports.summaryCopiedBtn') : t('reports.copySummaryBtn')}</span>
            </button>
            <button
              type="button"
              onClick={handleExcelExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>{t('reports.exportExcelBtn')}</span>
            </button>
            <button
              type="button"
              onClick={handlePdfExport}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileText className="h-4 w-4" />
              <span>{exportingPdf ? t('reports.preparingPdf') : t('reports.exportPdfBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handlePrint()}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-4 w-4" />
              <span>{t('repOrders.printBtn')}</span>
            </button>
          </div>
        </div>

        {/* Report View Tabs + Sort Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit max-w-full overflow-x-auto">
            {(
              [
                { id: 'daily', label: t('reports.tabDaily') },
                { id: 'products', label: t('reports.tabProducts') },
                { id: 'brands', label: t('reports.tabBrands') },
                { id: 'reps', label: t('reports.tabReps') },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {(tab === 'daily' || tab === 'products') && (
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setProductSort('brand')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  productSort === 'brand'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('reports.sortByBrand')}
              </button>
              <button
                type="button"
                onClick={() => setProductSort('qty')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  productSort === 'qty'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ArrowDownWideNarrow className="h-3.5 w-3.5" />
                <span>{t('reports.sortByQty')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Multi-Dimensional Filter Grid */}
        <div className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="relative lg:col-span-4">
            <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
              placeholder={t('reports.searchProductPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white pr-9 pl-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          <div className="lg:col-span-3">
            <select
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              aria-label={t('app.brand')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            >
              <option value="all">{t('reports.filterAllBrands')}</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              aria-label={t('app.city')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            >
              <option value="all">{t('reports.filterAllCities')}</option>
              {cityOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | SubmissionStatus)}
              aria-label={t('app.status')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            >
              <option value="all">{t('reports.filterAllStatuses')}</option>
              <option value="submitted">{getSubmissionStatusLabel('submitted', language)}</option>
              <option value="updated">{getSubmissionStatusLabel('updated', language)}</option>
              <option value="approved">{getSubmissionStatusLabel('approved', language)}</option>
              <option value="locked">{getSubmissionStatusLabel('locked', language)}</option>
            </select>
          </div>

          <div className="lg:col-span-1 flex justify-end">
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetFilters}
                title={t('reports.resetFiltersBtn')}
                className="inline-flex items-center justify-center gap-1 w-full rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span className="lg:hidden">{t('reports.resetFiltersBtn')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Representative Filter (All by default, or Checkbox Selection) */}
        {scopedSubmissions.length > 0 && (
          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Users className="h-4 w-4 text-slate-500" />
                  <span>{t('reports.repFilterLabel')}</span>
                </div>
                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setRepFilterMode('all')}
                    className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      repFilterMode === 'all'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('reports.repFilterAll')} ({scopedSubmissions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepFilterMode('selected')}
                    className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      repFilterMode === 'selected'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t('reports.repFilterSelected')}
                    {repFilterMode === 'selected'
                      ? ` (${scopedSubmissions.filter((s) => activeSelectedSet.has(s.id)).length})`
                      : ''}
                  </button>
                </div>
              </div>

              {repFilterMode === 'selected' && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500 font-mono-num">
                    {t('reports.repFilterSelectedCount', {
                      selected: scopedSubmissions.filter((s) => activeSelectedSet.has(s.id)).length,
                      total: scopedSubmissions.length,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={handleSelectAllReps}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {t('reports.repFilterSelectAll')}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelectedReps}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    {t('reports.repFilterClear')}
                  </button>
                </div>
              )}
            </div>

            {repFilterMode === 'selected' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
                {scopedSubmissions.map((sub) => {
                  const checked = activeSelectedSet.has(sub.id);
                  return (
                    <label
                      key={sub.id}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer transition-colors select-none ${
                        checked
                          ? 'border-slate-900 bg-slate-50 text-slate-900 font-semibold'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSubSelection(sub.id)}
                        className="h-4 w-4 rounded border-slate-300 accent-slate-900 shrink-0 cursor-pointer"
                      />
                      <span className="min-w-0 truncate">
                        {sub.repName}
                        {sub.cityName ? (
                          <span className="text-teal-700 font-normal"> · {sub.cityName}</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Report KPI Summary Strip (Hidden during Print on Reps tab so A4 grid stays pure) */}
      {submissions.length > 0 && (
        <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <p className="text-xs font-medium text-slate-500">{t('reports.kpiOrders')}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-slate-900 font-mono-num">
                {filteredSubmissions.length}
              </span>
              {filteredSubmissions.length !== submissions.length && (
                <span className="text-xs text-slate-500 font-mono-num">
                  {t('reports.kpiOfTotal', { total: submissions.length })}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <p className="text-xs font-medium text-slate-500">{t('reports.kpiDistinctProducts')}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 font-mono-num">
              {aggregated.uniqueProductCount}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <p className="text-xs font-medium text-slate-500">{t('reports.kpiGrandTotal')}</p>
            <p className="mt-1 text-2xl font-bold text-teal-700 font-mono-num">
              {aggregated.grandTotalUnits}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <p className="text-xs font-medium text-slate-500">{t('reports.kpiBrandsCities')}</p>
            <p className="mt-1.5 text-sm font-bold text-slate-900 font-mono-num">
              {t('reports.kpiBrandsCitiesMeta', {
                brands: aggregated.brandSummaries.length,
                cities: distinctCitiesCount,
              })}
            </p>
          </div>
        </div>
      )}

      {/* Printable & PDF Exportable Report Sheet */}
      <div
        ref={printRef}
        dir="rtl"
        className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6 print:border-0 print:rounded-none print:p-0 print:space-y-3"
      >
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4 ${
            tab === 'reps' ? 'no-print' : ''
          }`}
        >
          <div>
            <h2 className="text-xl font-bold text-slate-900">{companyName}</h2>
            <p className="text-sm text-slate-600 mt-0.5">{t('reports.sheetSubtitle')}</p>
            {activeFilterSummaryText && (
              <p className="text-xs text-teal-700 font-medium mt-1">{activeFilterSummaryText}</p>
            )}
          </div>
          <div className="text-right sm:text-left text-xs text-slate-600 space-y-1 font-mono-num">
            <div>
              {t('reports.workingDateMeta')}{' '}
              <strong className="text-slate-900">{workingDate}</strong>
            </div>
            <div>{t('reports.totalRepsMeta', { count: filteredSubmissions.length })}</div>
            <div>{t('reports.grandTotalMeta', { total: aggregated.grandTotalUnits })}</div>
          </div>
        </div>

        {submissions.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            {t('reports.emptyForDatePrefix')}{' '}
            <span className="font-mono-num">{workingDate}</span>{' '}
            {t('reports.emptyForDateSuffix')}
          </div>
        ) : filteredSubmissions.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-slate-500">
              {repFilterMode === 'selected' && activeSelectedIds.length === 0
                ? t('reports.repFilterEmptySelection')
                : t('reports.filteredEmptyTitle')}
            </p>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="no-print inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t('reports.resetFiltersBtn')}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {(tab === 'daily' || tab === 'brands') && (
              <div className="print-break-inside-avoid space-y-3">
                <h3 className="text-sm font-bold text-slate-900">{t('reports.tabBrands')}</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse border border-slate-200 text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-700 font-semibold">
                        <th className="border border-slate-200 py-2.5 px-3">{t('app.brand')}</th>
                        <th className="border border-slate-200 py-2.5 px-3">
                          {t('reports.colProductTypeCount')}
                        </th>
                        <th className="border border-slate-200 py-2.5 px-3">
                          {t('reports.colShare')}
                        </th>
                        <th className="border border-slate-200 py-2.5 px-3 text-left">
                          {t('demand.kpiGrandTotal')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {aggregated.brandSummaries.map((b) => {
                        const sharePct =
                          aggregated.grandTotalUnits > 0
                            ? Math.round((b.totalQuantity / aggregated.grandTotalUnits) * 100)
                            : 0;
                        return (
                          <tr key={b.brandId} className="hover:bg-slate-50/70">
                            <td className="border border-slate-200 py-2 px-3 font-semibold text-slate-900">
                              {b.brandName}
                            </td>
                            <td className="border border-slate-200 py-2 px-3 font-mono-num text-slate-700">
                              {b.productCount}
                            </td>
                            <td className="border border-slate-200 py-2 px-3 font-mono-num text-slate-600">
                              {sharePct}%
                            </td>
                            <td className="border border-slate-200 py-2 px-3 text-left font-mono-num font-bold text-slate-900">
                              {b.totalQuantity}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {(tab === 'daily' || tab === 'products') && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-slate-900">{t('reports.tabProducts')}</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse border border-slate-200 text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-700 font-semibold">
                        <th className="border border-slate-200 py-2.5 px-3">{t('app.brand')}</th>
                        <th className="border border-slate-200 py-2.5 px-3">{t('app.product')}</th>
                        <th className="border border-slate-200 py-2.5 px-3">{t('app.unit')}</th>
                        <th className="border border-slate-200 py-2.5 px-3">
                          {t('reports.colRepBreakdowns')}
                        </th>
                        <th className="border border-slate-200 py-2.5 px-3 text-left">
                          {t('reports.colGrandTotal')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedProductTotals.map((p) => (
                        <tr key={p.productId} className="hover:bg-slate-50/70">
                          <td className="border border-slate-200 py-2 px-3 text-slate-700">
                            {p.brandName}
                          </td>
                          <td className="border border-slate-200 py-2 px-3 font-semibold text-slate-900">
                            {p.productName}
                          </td>
                          <td className="border border-slate-200 py-2 px-3 text-slate-600">
                            {p.unit}
                          </td>
                          <td className="border border-slate-200 py-2 px-3 text-slate-600">
                            {p.breakdowns
                              .map((b) =>
                                b.cityName
                                  ? `${b.repName} (${b.cityName}: ${b.quantity})`
                                  : `${b.repName} (${b.quantity})`
                              )
                              .join(' · ')}
                          </td>
                          <td className="border border-slate-200 py-2 px-3 text-left font-mono-num font-bold text-slate-900">
                            {p.totalQuantity}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {(tab === 'daily' || tab === 'reps') && (
              <div className="space-y-3 print:space-y-1">
                <h3
                  className={`text-sm font-bold text-slate-900 ${
                    tab === 'reps' ? 'no-print' : ''
                  }`}
                >
                  {t('reports.tabReps')}
                </h3>
                <CityOrdersPrintGrid
                  submissions={filteredSubmissions}
                  brands={brands}
                  productsById={productsById}
                  language={language}
                  locale={locale}
                  dateTitle={tab === 'reps' ? t('reports.workingDateMeta') : undefined}
                  dateLabel={tab === 'reps' ? workingDate : undefined}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Dedicated A4-width off-screen render for crisp single-page PDF capture */}
      {exportingPdf && tab === 'reps' && filteredSubmissions.length > 0 && (
        <div
          aria-hidden="true"
          className="no-print fixed -left-[99999px] top-0 w-[748px] bg-white p-1 pointer-events-none"
        >
          <div ref={pdfGridRef} dir="rtl" className="bg-white">
            <CityOrdersPrintGrid
              submissions={filteredSubmissions}
              brands={brands}
              productsById={productsById}
              language={language}
              locale={locale}
              dateTitle={t('reports.workingDateMeta')}
              dateLabel={workingDate}
              forcePrintLayout
            />
          </div>
        </div>
      )}
    </div>
  );
}
