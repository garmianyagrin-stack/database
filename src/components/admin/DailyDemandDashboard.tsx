import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Calendar,
  Lock,
  Unlock,
  CheckCircle2,
  Eye,
  History,
  X,
  Search,
  ChevronDown,
  ChevronUp,
  Pencil,
  Save,
  Trash2,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { deleteSubmissionWithAuditLogs } from '../../lib/submissions';
import {
  aggregateDailyDemand,
  createProductsByIdMap,
  formatDateTimeDisplay,
  getSubmissionStatusClass,
  getSubmissionStatusLabel,
  getTodayDateStr,
  getTomorrowDateStr,
  groupSubmissionItemsByBrand,
  matchesProductSearch,
  resolveSubmissionItemProductName,
} from '../../lib/utils';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { AdminSubmissionEditModal } from './AdminSubmissionEditModal';
import type {
  AuditLog,
  Brand,
  City,
  DailyPeriod,
  Product,
  Representative,
  Submission,
  SubmissionStatus,
} from '../../types/domain';

interface DailyDemandDashboardProps {
  workingDate: string;
  onChangeWorkingDate: (date: string) => void;
  brands: Brand[];
  products: Product[];
  cities: City[];
  representatives: Representative[];
  submissions: Submission[];
  submissionsLoading: boolean;
  dailyPeriod: DailyPeriod | null;
}

export function DailyDemandDashboard({
  workingDate,
  onChangeWorkingDate,
  brands,
  products,
  cities,
  representatives,
  submissions,
  submissionsLoading,
  dailyPeriod,
}: DailyDemandDashboardProps) {
  const { user, adminProfile } = useAuth();
  const { language, locale, t } = useLanguage();
  const { showToast } = useToast();

  const [periodNote, setPeriodNote] = useState(dailyPeriod?.note ?? '');
  const [togglingPeriod, setTogglingPeriod] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [confirmDeletePeriod, setConfirmDeletePeriod] = useState(false);
  const [deletingPeriod, setDeletingPeriod] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [brandFilter, setBrandFilter] = useState('all');
  const [expandedProducts, setExpandedProducts] = useState<Set<string>>(new Set());

  // Submission inspection, edit, delete & audit logs modal
  const [inspectSubmission, setInspectSubmission] = useState<Submission | null>(null);
  const [editingSubmission, setEditingSubmission] = useState<Submission | null>(null);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [deletingSubId, setDeletingSubId] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);

  useEffect(() => {
    setPeriodNote(dailyPeriod?.note ?? '');
  }, [dailyPeriod, workingDate]);

  useEffect(() => {
    if (!inspectSubmission) {
      setAuditLogs([]);
      return;
    }
    setAuditLoading(true);
    const q = query(
      collection(db, 'submissions', inspectSubmission.id, 'audit_logs'),
      orderBy('timestamp', 'desc'),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setAuditLogs(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
        );
        setAuditLoading(false);
      },
      (err) => {
        setAuditLoading(false);
        handleFirestoreError(
          err,
          OperationType.LIST,
          `submissions/${inspectSubmission.id}/audit_logs`
        );
      }
    );
    return unsub;
  }, [inspectSubmission]);

  const productsById = useMemo(() => createProductsByIdMap(products), [products]);

  const aggregated = useMemo(
    () => aggregateDailyDemand(submissions, brands, products, locale, language),
    [submissions, brands, products, locale, language]
  );

  const isClosed = dailyPeriod?.isClosed ?? false;
  const activeRepCount = representatives.filter((r) => r.status === 'active').length;
  const uniqueSubmittingReps = new Set(submissions.map((s) => s.repId)).size;

  const handleTogglePeriod = async () => {
    if (!user) return;
    setTogglingPeriod(true);
    const nextClosed = !isClosed;
    try {
      await setDoc(doc(db, 'daily_periods', workingDate), {
        workingDate,
        isClosed: nextClosed,
        note: periodNote.trim().slice(0, 200),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      showToast({
        type: 'success',
        title: nextClosed
          ? t('demand.periodClosedToast', { date: workingDate })
          : t('demand.periodOpenedToast', { date: workingDate }),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `daily_periods/${workingDate}`);
    } finally {
      setTogglingPeriod(false);
    }
  };

  const handleSavePeriodNote = async () => {
    if (!user) return;
    setSavingNote(true);
    try {
      await setDoc(doc(db, 'daily_periods', workingDate), {
        workingDate,
        isClosed,
        note: periodNote.trim().slice(0, 200),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      showToast({
        type: 'success',
        title: t('demand.noteSavedToast', { date: workingDate }),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `daily_periods/${workingDate}`);
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeletePeriod = async () => {
    if (!dailyPeriod) return;
    setDeletingPeriod(true);
    try {
      await deleteDoc(doc(db, 'daily_periods', workingDate));
      setConfirmDeletePeriod(false);
      setPeriodNote('');
      showToast({
        type: 'success',
        title: t('demand.periodDeletedTitle', { date: workingDate }),
        description: t('demand.periodDeletedDesc'),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `daily_periods/${workingDate}`);
    } finally {
      setDeletingPeriod(false);
    }
  };

  const handleDeleteSubmission = async (submission: Submission) => {
    setDeletingSubId(submission.id);
    try {
      await deleteSubmissionWithAuditLogs(submission.id);
      setConfirmDeleteSubId(null);
      if (inspectSubmission?.id === submission.id) {
        setInspectSubmission(null);
      }
      showToast({
        type: 'success',
        title: t('demand.deletedToast'),
        description: `${submission.repName} · ${submission.workingDate}`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `submissions/${submission.id}`);
    } finally {
      setDeletingSubId(null);
    }
  };

  const handleUpdateSubmissionStatus = async (
    submission: Submission,
    nextStatus: SubmissionStatus
  ) => {
    if (!user) return;
    try {
      const batch = writeBatch(db);
      const subRef = doc(db, 'submissions', submission.id);
      const logRef = doc(collection(db, 'submissions', submission.id, 'audit_logs'));
      const statusLabel = getSubmissionStatusLabel(nextStatus, language);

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
        summary: t('demand.statusAuditSummary', { status: statusLabel }),
        timestamp: serverTimestamp(),
      });

      await batch.commit();
      showToast({
        type: 'success',
        title: t('demand.statusChangedToast', { status: statusLabel }),
        description: submission.repName,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `submissions/${submission.id}`);
    }
  };

  const toggleProductExpand = (productId: string) => {
    setExpandedProducts((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const filteredBrandSummaries = useMemo(() => {
    return aggregated.brandSummaries
      .filter((b) => (brandFilter === 'all' ? true : b.brandId === brandFilter))
      .map((b) => ({
        ...b,
        products: b.products.filter((p) =>
          matchesProductSearch(
            productsById.get(p.productId),
            searchQuery,
            p.productName,
            p.brandName
          )
        ),
      }))
      .filter((b) => b.products.length > 0);
  }, [aggregated.brandSummaries, brandFilter, searchQuery, productsById]);

  return (
    <div className="space-y-6">
      {/* Top Control Bar: Working Date & Period Lock */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500" />
              <label htmlFor="admin-working-date" className="text-sm font-bold text-slate-900">
                {t('demand.workingDateLabel')}
              </label>
            </div>
            <input
              id="admin-working-date"
              type="date"
              dir="ltr"
              value={workingDate}
              onChange={(e) => e.target.value && onChangeWorkingDate(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => onChangeWorkingDate(getTomorrowDateStr())}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  workingDate === getTomorrowDateStr()
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('app.tomorrowNextDay')}
              </button>
              <button
                type="button"
                onClick={() => onChangeWorkingDate(getTodayDateStr())}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  workingDate === getTodayDateStr()
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('app.today')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={periodNote}
              onChange={(e) => setPeriodNote(e.target.value)}
              placeholder={t('demand.periodNotePlaceholder')}
              maxLength={200}
              className="w-full sm:w-52 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs focus:bg-white focus:border-teal-600 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSavePeriodNote()}
              disabled={savingNote}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingNote ? '...' : t('demand.saveNoteBtn')}</span>
            </button>
            <button
              type="button"
              onClick={handleTogglePeriod}
              disabled={togglingPeriod}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                isClosed
                  ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                  : 'bg-rose-700 text-white hover:bg-rose-800'
              }`}
            >
              {isClosed ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              <span>
                {isClosed ? t('demand.openPeriodBtn') : t('demand.closePeriodBtn')}
              </span>
            </button>
            {dailyPeriod &&
              (confirmDeletePeriod ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5">
                  <span className="text-[11px] font-semibold text-rose-800">
                    {t('app.confirmQuestion')}
                  </span>
                  <button
                    type="button"
                    disabled={deletingPeriod}
                    onClick={() => void handleDeletePeriod()}
                    className="rounded bg-rose-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                  >
                    {deletingPeriod ? '...' : t('app.yes')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePeriod(false)}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 cursor-pointer"
                  >
                    {t('app.no')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeletePeriod(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t('demand.deleteRecordBtn')}</span>
                </button>
              ))}
          </div>
        </div>
      </div>

      {/* 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t('demand.kpiRepsSubmitting')}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono-num text-slate-900">
            {uniqueSubmittingReps}{' '}
            <span className="text-sm font-normal text-slate-400">
              / {activeRepCount} · {t('demand.kpiOrdersSuffix', { count: submissions.length })}
            </span>
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t('demand.kpiUniqueProducts')}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono-num text-slate-900">
            {aggregated.uniqueProductCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t('demand.kpiGrandTotal')}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono-num text-teal-700">
            {aggregated.grandTotalUnits}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">{t('demand.kpiPeriodStatus')}</p>
          <p
            className={`mt-1.5 text-base font-bold ${
              isClosed ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {isClosed ? t('demand.periodClosedText') : t('demand.periodOpenText')}
          </p>
        </div>
      </div>

      {/* Section 1: Automatic Consolidated Product Demand Calculation */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('demand.sectionTitle')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('demand.sectionSubtitle')}{' '}
              <span className="font-mono-num">{workingDate}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              aria-label={t('demand.brandFilterAria')}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs focus:bg-white focus:border-teal-600 focus:outline-none"
            >
              <option value="all">{t('app.allBrands')}</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('demand.searchProductsPlaceholder')}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 pr-9 pl-3 py-1.5 text-xs focus:bg-white focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {submissionsLoading ? (
          <div className="p-8 space-y-3">
            <div className="h-9 rounded bg-slate-100 animate-pulse" />
            <div className="h-9 rounded bg-slate-100 animate-pulse" />
            <div className="h-9 rounded bg-slate-100 animate-pulse" />
          </div>
        ) : filteredBrandSummaries.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {t('demand.noOrdersForDatePrefix')}{' '}
            <span className="font-mono-num">{workingDate}</span> {t('demand.noOrdersForDateSuffix')}
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredBrandSummaries.map((brandGroup) => (
              <div key={brandGroup.brandId}>
                <div className="flex items-center justify-between bg-slate-50 px-5 py-2.5 border-b border-slate-100">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <span>{brandGroup.brandName}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-xs font-normal text-slate-500 font-mono-num">
                      {t('demand.brandProductCount', { count: brandGroup.products.length })}
                    </span>
                  </div>
                  <span className="text-xs font-bold text-teal-800 font-mono-num">
                    {t('demand.brandTotalLabel', { total: brandGroup.totalQuantity })}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 text-xs font-semibold text-slate-500">
                        <th className="py-2.5 px-5">{t('demand.colProductName')}</th>
                        <th className="py-2.5 px-4">{t('demand.colUnit')}</th>
                        <th className="py-2.5 px-4">{t('demand.colParticipants')}</th>
                        <th className="py-2.5 px-4">{t('demand.colRepBreakdown')}</th>
                        <th className="py-2.5 px-5 text-left">{t('demand.colTotalNeeded')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {brandGroup.products.map((prod) => {
                        const isExpanded = expandedProducts.has(prod.productId);
                        return (
                          <tr key={prod.productId} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-5 font-medium text-slate-900">
                              {prod.productName}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-slate-600">{prod.unit}</td>
                            <td className="py-2.5 px-4 text-xs font-mono-num text-slate-600">
                              {t('demand.repCountUnit', { count: prod.repCount })}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-slate-600">
                              <button
                                type="button"
                                onClick={() => toggleProductExpand(prod.productId)}
                                className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900 font-medium cursor-pointer"
                              >
                                <span>
                                  {isExpanded
                                    ? t('demand.hideDetails')
                                    : prod.breakdowns
                                        .slice(0, 2)
                                        .map((b) =>
                                          b.cityName
                                            ? `${b.repName} (${b.cityName}): ${b.quantity}`
                                            : `${b.repName}: ${b.quantity}`
                                        )
                                        .join(' · ') +
                                      (prod.breakdowns.length > 2
                                        ? ` (+${prod.breakdowns.length - 2})`
                                        : '')}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                              </button>
                              {isExpanded && (
                                <div className="mt-2 space-y-1 border-t border-slate-100 pt-2">
                                  {prod.breakdowns.map((b) => (
                                    <div
                                      key={b.submissionId}
                                      className="flex items-center justify-between text-xs"
                                    >
                                      <span className="text-slate-700">
                                        {b.repName}
                                        {b.cityName ? (
                                          <span className="text-teal-700"> ({b.cityName})</span>
                                        ) : null}
                                      </span>
                                      <span className="font-mono-num font-semibold text-slate-900">
                                        {b.quantity} {prod.unit}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-5 text-left font-mono-num font-bold text-slate-900">
                              {prod.totalQuantity}{' '}
                              <span className="text-xs font-normal text-slate-500">
                                {prod.unit}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 2: Individual Representative Submissions */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-bold text-slate-900">
            {t('demand.repSubmissionsTitle', { count: submissions.length })}
          </h2>
          <span className="text-xs text-slate-500 font-mono-num">{workingDate}</span>
        </div>

        {submissions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {t('demand.noRepOrdersForDate')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">{t('demand.colRepName')}</th>
                  <th className="py-3 px-4">{t('demand.colCity')}</th>
                  <th className="py-3 px-4">{t('demand.colStatus')}</th>
                  <th className="py-3 px-4">{t('demand.colItemCount')}</th>
                  <th className="py-3 px-4">{t('demand.colTotalQty')}</th>
                  <th className="py-3 px-4">{t('demand.colLastUpdated')}</th>
                  <th className="py-3 px-4 text-left">{t('app.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {submissions.map((sub) => (
                  <tr key={sub.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{sub.repName}</div>
                      <div className="text-xs text-slate-500 font-mono-num" dir="ltr">
                        @{sub.repUsername}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold text-teal-800">
                      {sub.cityName || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${getSubmissionStatusClass(sub.status)}`}
                      >
                        {getSubmissionStatusLabel(sub.status, language)}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono-num text-slate-700">{sub.itemCount}</td>
                    <td className="py-3 px-4 font-mono-num font-bold text-slate-900">
                      {sub.totalQuantity}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-num text-slate-500">
                      {formatDateTimeDisplay(sub.updatedAt ?? sub.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setInspectSubmission(sub)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{t('demand.detailsBtn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSubmission(sub)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>{t('app.edit')}</span>
                        </button>
                        {sub.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateSubmissionStatus(sub, 'approved')}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{t('demand.approveBtn')}</span>
                          </button>
                        )}
                        {sub.status !== 'locked' ? (
                          <button
                            type="button"
                            onClick={() => handleUpdateSubmissionStatus(sub, 'locked')}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                          >
                            <Lock className="h-3.5 w-3.5" />
                            <span>{t('demand.lockBtn')}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleUpdateSubmissionStatus(sub, 'updated')}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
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
                              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              {t('app.no')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSubId(sub.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{t('app.delete')}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Submission Detail & Audit History Modal */}
      {inspectSubmission && (() => {
        const liveInspect =
          submissions.find((s) => s.id === inspectSubmission.id) ?? inspectSubmission;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
            <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {t('demand.inspectTitle', { repName: liveInspect.repName })}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono-num">
                    {liveInspect.workingDate} · @{liveInspect.repUsername}
                    {liveInspect.cityName ? ` · ${liveInspect.cityName}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSubmission(liveInspect)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>{t('app.edit')}</span>
                  </button>
                  {confirmDeleteSubId === liveInspect.id ? (
                    <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1">
                      <button
                        type="button"
                        disabled={deletingSubId === liveInspect.id}
                        onClick={() => void handleDeleteSubmission(liveInspect)}
                        className="rounded bg-rose-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                      >
                        {deletingSubId === liveInspect.id ? '...' : t('app.yesDelete')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSubId(null)}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 cursor-pointer"
                      >
                        {t('app.no')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteSubId(liveInspect.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t('app.delete')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectSubmission(null)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                <div>
                  <h4 className="text-xs font-bold text-slate-700 mb-2.5">
                    {t('demand.requestedProductsTitle')}
                  </h4>
                  <div className="space-y-3">
                    {groupSubmissionItemsByBrand(liveInspect.items, {
                      brands,
                      productsById,
                      lang: language,
                      locale,
                    }).map((group) => (
                      <div
                        key={group.brandId}
                        className="rounded-lg border border-slate-200 overflow-hidden"
                      >
                        <div className="flex items-center justify-between gap-2 bg-slate-50 border-b border-slate-200 px-3.5 py-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-teal-800 truncate">
                              {group.brandName}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono-num text-[11px] text-slate-500">
                              {t('demand.brandProductCount', { count: group.itemCount })}
                            </span>
                          </div>
                          <span className="font-mono-num font-bold text-slate-800 shrink-0">
                            {t('demand.brandTotalLabel', { total: group.totalQuantity })}
                          </span>
                        </div>
                        <table className="w-full text-right border-collapse text-xs">
                          <thead>
                            <tr className="bg-white border-b border-slate-100 text-[11px] text-slate-500">
                              <th className="py-1.5 px-3">{t('app.product')}</th>
                              <th className="py-1.5 px-3 text-left">{t('app.quantity')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {group.items.map((item) => (
                              <tr key={item.productId}>
                                <td className="py-2 px-3 font-medium text-slate-900">
                                  {resolveSubmissionItemProductName(item, productsById, language)}
                                </td>
                                <td className="py-2 px-3 text-left font-mono-num font-bold text-slate-900">
                                  {item.quantity} {item.unit}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                  {liveInspect.note && (
                    <p className="mt-2.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                      {t('demand.repNotePrefix', { note: liveInspect.note })}
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-center gap-2 mb-2.5">
                    <History className="h-4 w-4 text-slate-500" />
                    <h4 className="text-xs font-bold text-slate-700">{t('demand.auditLogTitle')}</h4>
                  </div>
                  {auditLoading ? (
                    <p className="text-xs text-slate-500">{t('demand.loadingHistory')}</p>
                  ) : auditLogs.length === 0 ? (
                    <p className="text-xs text-slate-500">{t('demand.noAuditLogs')}</p>
                  ) : (
                    <div className="space-y-2">
                      {auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-semibold text-slate-900">{log.actorName}</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span className="text-slate-600">{log.summary}</span>
                          </div>
                          <span className="font-mono-num text-slate-500">
                            {formatDateTimeDisplay(log.timestamp)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {editingSubmission && (
        <AdminSubmissionEditModal
          submission={editingSubmission}
          brands={brands}
          products={products}
          cities={cities}
          onClose={() => setEditingSubmission(null)}
        />
      )}
    </div>
  );
}
