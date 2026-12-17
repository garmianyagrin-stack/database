import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Lock,
  Pencil,
  Printer,
  Search,
  Trash2,
  Unlock,
  UserCheck,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { deleteSubmissionWithAuditLogs } from '../../lib/submissions';
import {
  aggregateDailyDemand,
  createProductsByIdMap,
  formatDateTimeDisplay,
  getRepStatusColor,
  getRepStatusLabel,
  getSubmissionStatusClass,
  getSubmissionStatusLabel,
  getTodayDateStr,
  getTomorrowDateStr,
  groupSubmissionItemsByBrand,
  resolveSubmissionItemProductName,
} from '../../lib/utils';
import { exportDemandToExcel, exportReportToPdf, tryNativePrint } from '../../lib/exports';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { AdminSubmissionEditModal } from './AdminSubmissionEditModal';
import { CityOrdersPrintGrid } from './CityOrdersPrintGrid';
import type {
  Brand,
  City,
  GlobalSettings,
  Product,
  Representative,
  Submission,
  SubmissionStatus,
} from '../../types/domain';

interface RepOrdersByDateViewProps {
  representatives: Representative[];
  brands: Brand[];
  products: Product[];
  cities: City[];
  settings: GlobalSettings | null;
}

type DateFilterMode = 'single' | 'range' | 'all';

export function RepOrdersByDateView({
  representatives,
  brands,
  products,
  cities,
  settings,
}: RepOrdersByDateViewProps) {
  const { user, adminProfile } = useAuth();
  const { language, locale, t } = useLanguage();
  const { showToast } = useToast();
  const pdfGridRef = useRef<HTMLDivElement>(null);

  const [selectedRepId, setSelectedRepId] = useState<string>(
    () => representatives[0]?.uid ?? ''
  );
  const [repSearch, setRepSearch] = useState('');
  const [dateMode, setDateMode] = useState<DateFilterMode>('single');
  const [singleDate, setSingleDate] = useState<string>(() => getTomorrowDateStr());
  const [fromDate, setFromDate] = useState<string>(() => getTodayDateStr());
  const [toDate, setToDate] = useState<string>(() => getTomorrowDateStr());

  const [repSubmissions, setRepSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [editingSubmission, setEditingSubmission] = useState<Submission | null>(null);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [deletingSubId, setDeletingSubId] = useState<string | null>(null);

  // Keep selectedRepId valid when representatives list loads
  useEffect(() => {
    if (representatives.length === 0) return;
    if (!selectedRepId || !representatives.some((r) => r.uid === selectedRepId)) {
      setSelectedRepId(representatives[0].uid);
    }
  }, [representatives, selectedRepId]);

  const selectedRep = useMemo(
    () => representatives.find((r) => r.uid === selectedRepId) ?? null,
    [representatives, selectedRepId]
  );

  const selectedRepBrandNames = useMemo(() => {
    if (!selectedRep) return [];
    return (selectedRep.assignedBrands ?? [])
      .map((id) => brands.find((b) => b.id === id)?.name)
      .filter((name): name is string => Boolean(name));
  }, [selectedRep, brands]);

  // Real-time subscription to the chosen representative's submissions
  useEffect(() => {
    if (!selectedRepId) {
      setRepSubmissions([]);
      return;
    }
    setLoading(true);
    const q = query(
      collection(db, 'submissions'),
      where('repId', '==', selectedRepId),
      limit(120)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
          .sort((a, b) => b.workingDate.localeCompare(a.workingDate));
        setRepSubmissions(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'submissions');
      }
    );
    return unsub;
  }, [selectedRepId]);

  const filteredSubmissions = useMemo(() => {
    if (dateMode === 'single') {
      return repSubmissions.filter((s) => s.workingDate === singleDate);
    }
    if (dateMode === 'range') {
      const start = fromDate <= toDate ? fromDate : toDate;
      const end = fromDate <= toDate ? toDate : fromDate;
      return repSubmissions.filter(
        (s) => s.workingDate >= start && s.workingDate <= end
      );
    }
    return repSubmissions;
  }, [repSubmissions, dateMode, singleDate, fromDate, toDate]);

  const productsById = useMemo(() => createProductsByIdMap(products), [products]);

  const aggregated = useMemo(
    () => aggregateDailyDemand(filteredSubmissions, brands, products, locale, language),
    [filteredSubmissions, brands, products, locale, language]
  );

  const filteredRepList = useMemo(() => {
    const q = repSearch.trim().toLowerCase();
    if (!q) return representatives;
    return representatives.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.username.toLowerCase().includes(q) ||
        r.region.toLowerCase().includes(q)
    );
  }, [representatives, repSearch]);

  const handleStatusChange = async (
    submission: Submission,
    nextStatus: SubmissionStatus
  ) => {
    if (!user) return;
    try {
      const batch = writeBatch(db);
      const subRef = doc(db, 'submissions', submission.id);
      const logRef = doc(collection(db, 'submissions', submission.id, 'audit_logs'));
      batch.update(subRef, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      batch.set(logRef, {
        action: 'status_changed',
        actorId: user.uid,
        actorName: adminProfile?.fullName || t('role.adminFallback'),
        actorRole: 'admin',
        itemCount: submission.itemCount,
        totalQuantity: submission.totalQuantity,
        summary: t('demand.statusAuditSummary', {
          status: getSubmissionStatusLabel(nextStatus, language),
        }),
        timestamp: serverTimestamp(),
      });
      await batch.commit();
      showToast({
        type: 'success',
        title: t('demand.statusChangedToast', {
          status: getSubmissionStatusLabel(nextStatus, language),
        }),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `submissions/${submission.id}`);
    }
  };

  const handleDeleteSubmission = async (submission: Submission) => {
    setDeletingSubId(submission.id);
    try {
      await deleteSubmissionWithAuditLogs(submission.id);
      setConfirmDeleteSubId(null);
      showToast({
        type: 'success',
        title: t('demand.deletedToast'),
        description: `${submission.workingDate}${submission.cityName ? ` · ${submission.cityName}` : ''}`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `submissions/${submission.id}`);
    } finally {
      setDeletingSubId(null);
    }
  };

  const dateLabel =
    dateMode === 'single'
      ? singleDate
      : dateMode === 'range'
        ? `${fromDate}_to_${toDate}`
        : 'All_Dates';

  const printDateDisplay = useMemo(() => {
    if (dateMode === 'single') return singleDate;
    if (dateMode === 'range') return `${fromDate} — ${toDate}`;
    const dates = Array.from(new Set(filteredSubmissions.map((s) => s.workingDate))).sort();
    if (dates.length === 0) return '';
    if (dates.length === 1) return dates[0];
    return `${dates[0]} — ${dates[dates.length - 1]}`;
  }, [dateMode, singleDate, fromDate, toDate, filteredSubmissions]);

  const handleExcel = () => {
    if (!selectedRep || filteredSubmissions.length === 0) {
      showToast({ type: 'info', title: t('repOrders.noExportData') });
      return;
    }
    exportDemandToExcel({
      workingDate: `${selectedRep.username}_${dateLabel}`,
      companyName: settings?.companyName || t('app.name'),
      productTotals: aggregated.productTotals,
      brandSummaries: aggregated.brandSummaries,
      repSummaries: aggregated.repSummaries,
      lang: language,
      productsById,
    });
    showToast({ type: 'success', title: t('repOrders.excelDownloaded') });
  };

  const handlePdf = async () => {
    if (!selectedRep || filteredSubmissions.length === 0) {
      showToast({ type: 'info', title: t('repOrders.noPdfData') });
      return;
    }
    setExportingPdf(true);
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      if (!pdfGridRef.current) {
        throw new Error('PDF container not ready');
      }
      await exportReportToPdf(
        pdfGridRef.current,
        `Rep_${selectedRep.username}_${dateLabel}.pdf`,
        {
          marginMm: 6,
          fitSinglePage: true,
        }
      );
      showToast({ type: 'success', title: t('repOrders.pdfDownloaded') });
    } catch {
      showToast({
        type: 'error',
        title: t('repOrders.pdfFailedTitle'),
        description: t('repOrders.pdfFailedDesc'),
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (!selectedRep || filteredSubmissions.length === 0) {
      showToast({ type: 'info', title: t('repOrders.noPdfData') });
      return;
    }

    const printedNatively = await tryNativePrint();
    if (printedNatively) return;

    setExportingPdf(true);
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      if (!pdfGridRef.current) {
        throw new Error('PDF container not ready');
      }
      await exportReportToPdf(
        pdfGridRef.current,
        `Rep_${selectedRep.username}_Print_${dateLabel}.pdf`,
        {
          marginMm: 6,
          fitSinglePage: true,
        }
      );
      showToast({
        type: 'info',
        title: t('reports.printFallbackPdfTitle'),
        description: t('reports.printFallbackPdfDesc'),
      });
    } catch {
      showToast({
        type: 'error',
        title: t('repOrders.pdfFailedTitle'),
        description: t('repOrders.pdfFailedDesc'),
      });
    } finally {
      setExportingPdf(false);
    }
  };

  if (representatives.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        {t('repOrders.noReps')}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start print:block">
      {/* Right Column: Representative List */}
      <aside className="no-print xl:col-span-3 rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">{t('repOrders.selectRep')}</h2>
            <span className="text-xs text-slate-500 font-mono-num">
              {representatives.length}
            </span>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={repSearch}
              onChange={(e) => setRepSearch(e.target.value)}
              placeholder={t('repOrders.searchRepPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 pr-9 pl-3 py-1.5 text-xs focus:bg-white focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
          {filteredRepList.map((rep) => {
            const isSelected = rep.uid === selectedRepId;
            return (
              <button
                key={rep.uid}
                type="button"
                onClick={() => setSelectedRepId(rep.uid)}
                className={`w-full text-right px-4 py-3 transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                  isSelected
                    ? 'bg-slate-900 text-white'
                    : 'hover:bg-slate-50 text-slate-900'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{rep.fullName}</p>
                  <p
                    className={`text-xs truncate ${
                      isSelected ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    @{rep.username} · {rep.region || t('repOrders.noRegion')}
                  </p>
                </div>
                <span
                  className={`text-xs font-medium shrink-0 ${
                    isSelected ? 'text-teal-300' : getRepStatusColor(rep.status)
                  }`}
                >
                  {getRepStatusLabel(rep.status, language)}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Left Column: Date Filters & Rep Orders */}
      <div className="xl:col-span-9 space-y-5 min-w-0 print:space-y-0 print:w-full">
        {/* Filter & Export Toolbar */}
        <div className="no-print rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="rounded-lg bg-slate-100 p-2 text-slate-700">
                <UserCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {selectedRep ? selectedRep.fullName : '—'}
                </h2>
                <p className="text-xs text-slate-500">
                  @{selectedRep?.username} · {selectedRep?.phone || t('repOrders.noPhone')} ·{' '}
                  {selectedRep?.region || t('repOrders.noRegion')}
                  {selectedRepBrandNames.length > 0 && (
                    <>
                      {' · '}
                      <span className="font-semibold text-teal-700">
                        {t('repOrders.brandsPrefix')} {selectedRepBrandNames.join('، ')}
                      </span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExcel}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>{t('repOrders.excelBtn')}</span>
              </button>
              <button
                type="button"
                onClick={handlePdf}
                disabled={exportingPdf}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>{exportingPdf ? '...' : t('repOrders.pdfBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handlePrint()}
                disabled={exportingPdf}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{t('repOrders.printBtn')}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit max-w-full overflow-x-auto">
              <button
                type="button"
                onClick={() => setDateMode('single')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  dateMode === 'single'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {t('repOrders.modeSingle')}
              </button>
              <button
                type="button"
                onClick={() => setDateMode('range')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  dateMode === 'range'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {t('repOrders.modeRange')}
              </button>
              <button
                type="button"
                onClick={() => setDateMode('all')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  dateMode === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {t('repOrders.modeAll')}
              </button>
            </div>

            {dateMode === 'single' && (
              <div className="flex flex-wrap items-center gap-2">
                <Calendar className="h-4 w-4 text-slate-400" />
                <input
                  type="date"
                  dir="ltr"
                  value={singleDate}
                  onChange={(e) => e.target.value && setSingleDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono-num"
                />
                <button
                  type="button"
                  onClick={() => setSingleDate(getTomorrowDateStr())}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {t('app.tomorrow')}
                </button>
                <button
                  type="button"
                  onClick={() => setSingleDate(getTodayDateStr())}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {t('app.today')}
                </button>
              </div>
            )}

            {dateMode === 'range' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-600">{t('repOrders.fromLabel')}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={fromDate}
                  onChange={(e) => e.target.value && setFromDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-num"
                />
                <span className="text-slate-600">{t('repOrders.toLabel')}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={toDate}
                  onChange={(e) => e.target.value && setToDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-num"
                />
              </div>
            )}
          </div>
        </div>

        {/* Compact A4 City-Box Print View (used during window.print()) */}
        {!loading && filteredSubmissions.length > 0 && (
          <div className="hidden print:block print-only" dir="rtl">
            <CityOrdersPrintGrid
              submissions={filteredSubmissions}
              brands={brands}
              productsById={productsById}
              language={language}
              locale={locale}
              dateTitle={t('reports.workingDateMeta')}
              dateLabel={printDateDisplay}
            />
          </div>
        )}

        {/* Interactive Screen Content (hidden during print) */}
        <div dir="rtl" className="no-print space-y-5">
          {/* Summary KPIs */}
          <div className="grid grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">{t('repOrders.kpiOrderCount')}</p>
              <p className="mt-1 text-2xl font-bold font-mono-num text-slate-900">
                {filteredSubmissions.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">{t('repOrders.kpiProductTypes')}</p>
              <p className="mt-1 text-2xl font-bold font-mono-num text-slate-900">
                {aggregated.uniqueProductCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">{t('repOrders.kpiGrandTotal')}</p>
              <p className="mt-1 text-2xl font-bold font-mono-num text-teal-700">
                {aggregated.grandTotalUnits}
              </p>
            </div>
          </div>

          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 space-y-3">
              <div className="h-10 rounded bg-slate-100 animate-pulse" />
              <div className="h-10 rounded bg-slate-100 animate-pulse" />
            </div>
          ) : filteredSubmissions.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              {dateMode === 'single'
                ? t('repOrders.emptyForSingle', {
                    repName: selectedRep?.fullName ?? '',
                    date: singleDate,
                  })
                : dateMode === 'range'
                  ? t('repOrders.emptyForRange', {
                      repName: selectedRep?.fullName ?? '',
                      from: fromDate,
                      to: toDate,
                    })
                  : t('repOrders.emptyForAll', {
                      repName: selectedRep?.fullName ?? '',
                    })}
            </div>
          ) : (
            <>
              {/* Combined Totals when multiple dates are selected (Grouped by Brand) */}
              {filteredSubmissions.length > 1 && (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
                    <h3 className="text-sm font-bold text-slate-900">
                      {t('repOrders.combinedTotalsTitle', {
                        repName: selectedRep?.fullName ?? '',
                      })}
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-200">
                    {aggregated.brandSummaries.map((brandGroup) => (
                      <div key={brandGroup.brandId}>
                        <div className="flex items-center justify-between gap-2 bg-slate-50/90 px-5 py-2 border-b border-slate-100 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-teal-800 truncate">
                              {brandGroup.brandName}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono-num text-slate-500">
                              {t('demand.brandProductCount', { count: brandGroup.productCount })}
                            </span>
                          </div>
                          <span className="font-mono-num font-bold text-slate-800 shrink-0">
                            {t('demand.brandTotalLabel', { total: brandGroup.totalQuantity })}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-right border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-slate-100 text-slate-500 font-semibold">
                                <th className="py-2 px-5">{t('app.product')}</th>
                                <th className="py-2 px-4">{t('app.unit')}</th>
                                <th className="py-2 px-5 text-left">{t('demand.colTotalQty')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {brandGroup.products.map((p) => (
                                <tr key={p.productId}>
                                  <td className="py-2 px-5 font-medium text-slate-900">
                                    {p.productName}
                                  </td>
                                  <td className="py-2 px-4 text-slate-600">{p.unit}</td>
                                  <td className="py-2 px-5 text-left font-mono-num font-bold text-slate-900">
                                    {p.totalQuantity}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Each Working Date Submission Card */}
              {filteredSubmissions.map((sub) => (
                <div
                  key={sub.id}
                  className="print-break-inside-avoid rounded-xl border border-slate-200 bg-white overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-sm font-bold font-mono-num text-slate-900">
                        {t('repOrders.cardWorkingDate', { date: sub.workingDate })}
                      </span>
                      {sub.cityName && (
                        <span className="text-xs font-bold text-teal-800">
                          · {t('repOrders.cityPrefix', { city: sub.cityName })}
                        </span>
                      )}
                      <span
                        className={`rounded border px-2 py-0.5 text-xs font-medium ${getSubmissionStatusClass(sub.status)}`}
                      >
                        {getSubmissionStatusLabel(sub.status, language)}
                      </span>
                      <span className="text-xs text-slate-500 font-mono-num">
                        {formatDateTimeDisplay(sub.updatedAt ?? sub.createdAt)}
                      </span>
                    </div>

                    <div className="no-print flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingSubmission(sub)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>{t('app.edit')}</span>
                      </button>
                      {sub.status !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(sub, 'approved')}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{t('demand.approveBtn')}</span>
                        </button>
                      )}
                      {sub.status !== 'locked' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(sub, 'locked')}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          <span>{t('demand.lockBtn')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(sub, 'updated')}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          <span>{t('demand.unlockBtn')}</span>
                        </button>
                      )}
                      {confirmDeleteSubId === sub.id ? (
                        <div className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5">
                          <span className="text-[11px] font-semibold text-rose-800">
                            {t('app.confirmQuestion')}
                          </span>
                          <button
                            type="button"
                            disabled={deletingSubId === sub.id}
                            onClick={() => void handleDeleteSubmission(sub)}
                            className="rounded bg-rose-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                          >
                            {deletingSubId === sub.id ? '...' : t('app.yes')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSubId(null)}
                            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 cursor-pointer"
                          >
                            {t('app.no')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSubId(sub.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{t('app.delete')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-slate-200">
                    {groupSubmissionItemsByBrand(sub.items, {
                      brands,
                      productsById,
                      lang: language,
                      locale,
                    }).map((group) => (
                      <div key={group.brandId}>
                        <div className="flex items-center justify-between gap-2 bg-teal-50/40 px-5 py-2 border-b border-slate-100 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-teal-800 truncate">
                              {group.brandName}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono-num text-slate-500">
                              {t('demand.brandProductCount', { count: group.itemCount })}
                            </span>
                          </div>
                          <span className="font-mono-num font-bold text-slate-800 shrink-0">
                            {t('demand.brandTotalLabel', { total: group.totalQuantity })}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-right border-collapse text-sm">
                            <thead>
                              <tr className="border-b border-slate-100 text-xs font-semibold text-slate-500">
                                <th className="py-2 px-5">{t('demand.colProductName')}</th>
                                <th className="py-2 px-4">{t('app.unit')}</th>
                                <th className="py-2 px-5 text-left">
                                  {t('repOrders.colRequestedQty')}
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {group.items.map((item) => (
                                <tr key={item.productId}>
                                  <td className="py-2.5 px-5 font-medium text-slate-900">
                                    {resolveSubmissionItemProductName(item, productsById, language)}
                                  </td>
                                  <td className="py-2.5 px-4 text-xs text-slate-500">
                                    {item.unit}
                                  </td>
                                  <td className="py-2.5 px-5 text-left font-mono-num font-bold text-slate-900">
                                    {item.quantity}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-5 py-2.5 text-xs text-slate-600">
                    <span>
                      {sub.note
                        ? t('repOrders.notePrefix', { note: sub.note })
                        : t('app.withoutNote')}
                    </span>
                    <span className="font-mono-num font-bold text-slate-900">
                      {t('repOrders.totalSummary', {
                        total: sub.totalQuantity,
                        count: sub.itemCount,
                      })}
                    </span>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {editingSubmission && (
        <AdminSubmissionEditModal
          submission={editingSubmission}
          brands={brands}
          products={products}
          cities={cities}
          onClose={() => setEditingSubmission(null)}
        />
      )}

      {/* Dedicated A4-width off-screen render for crisp single-page PDF capture */}
      {exportingPdf && filteredSubmissions.length > 0 && (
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
              dateLabel={printDateDisplay}
              forcePrintLayout
            />
          </div>
        </div>
      )}
    </div>
  );
}
