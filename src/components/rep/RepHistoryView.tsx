import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { Calendar, MessageCircle, Pencil, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { deleteSubmissionWithAuditLogs } from '../../lib/submissions';
import {
  buildWhatsAppShareData,
  createProductsByIdMap,
  formatDateTimeDisplay,
  getSubmissionStatusClass,
  getSubmissionStatusLabel,
  groupSubmissionItemsByBrand,
  resolveSubmissionItemProductName,
} from '../../lib/utils';
import { copyTextToClipboard } from '../../lib/whatsappTemplate';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import type {
  Brand,
  DailyPeriod,
  GlobalSettings,
  Product,
  Representative,
  Submission,
} from '../../types/domain';

interface RepHistoryViewProps {
  repProfile: Representative;
  brands?: Brand[];
  products: Product[];
  settings: GlobalSettings | null;
  onOpenSubmission: (workingDate: string, submissionId: string) => void;
}

export function RepHistoryView({
  repProfile,
  brands = [],
  products,
  settings,
  onOpenSubmission,
}: RepHistoryViewProps) {
  const { t, language } = useLanguage();
  const { showToast } = useToast();
  const productsById = useMemo(() => createProductsByIdMap(products), [products]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [deletingSubId, setDeletingSubId] = useState<string | null>(null);

  useEffect(() => {
    const q = query(
      collection(db, 'submissions'),
      where('repId', '==', repProfile.uid),
      limit(100)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
          .sort((a, b) => {
            const cmp = b.workingDate.localeCompare(a.workingDate);
            if (cmp !== 0) return cmp;
            const ta = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
            const tb = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setSubmissions(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'submissions');
      }
    );
    return unsub;
  }, [repProfile.uid]);

  const handleDeleteSubmission = async (sub: Submission) => {
    if (sub.status === 'approved' || sub.status === 'locked') {
      showToast({
        type: 'error',
        title: t('repForm.toastDeleteForbiddenTitle'),
        description: t('repForm.toastDeleteForbiddenDesc'),
      });
      return;
    }

    setDeletingSubId(sub.id);
    try {
      const periodSnap = await getDoc(doc(db, 'daily_periods', sub.workingDate));
      const periodData = periodSnap.exists() ? (periodSnap.data() as DailyPeriod) : null;
      if (periodData?.isClosed) {
        setConfirmDeleteSubId(null);
        showToast({
          type: 'error',
          title: t('repHistory.periodClosedToastTitle'),
          description: t('repHistory.periodClosedToastDesc', { date: sub.workingDate }),
        });
        return;
      }

      await deleteSubmissionWithAuditLogs(sub.id);
      setConfirmDeleteSubId(null);
      showToast({
        type: 'success',
        title: t('demand.deletedToast'),
        description: `${sub.workingDate}${
          sub.cityName ? ` · ${t('repOrders.cityPrefix', { city: sub.cityName })}` : ''
        }`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `submissions/${sub.id}`);
    } finally {
      setDeletingSubId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-24 rounded-xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-24 rounded-xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (submissions.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        {t('repHistory.empty')}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {submissions.map((sub) => {
        const waData = buildWhatsAppShareData(
          sub,
          settings?.adminWhatsappNumber ?? '',
          settings?.companyName || t('app.name'),
          repProfile.whatsappGroupLink,
          language,
          productsById,
          settings,
          brands
        );
        const brandGroups = groupSubmissionItemsByBrand(sub.items, {
          brands,
          productsById,
          lang: language,
        });

        return (
          <div key={sub.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <Calendar className="h-4 w-4 text-slate-500" />
                <span className="text-base font-bold font-mono-num text-slate-900">
                  {sub.workingDate}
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

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenSubmission(sub.workingDate, sub.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>{t('repHistory.openAndEdit')}</span>
                </button>
                {sub.status !== 'approved' && sub.status !== 'locked' &&
                  (confirmDeleteSubId === sub.id ? (
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1">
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
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 cursor-pointer"
                      >
                        {t('app.no')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteSubId(sub.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t('app.delete')}</span>
                    </button>
                  ))}
                {waData.url && (
                  <a
                    href={waData.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      void copyTextToClipboard(waData.message).then((ok) => {
                        if (ok && waData.groupUrl) {
                          showToast({
                            type: 'success',
                            title: t('repHistory.copiedForGroupTitle'),
                            description: t('repHistory.copiedForGroupDesc'),
                          });
                        }
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>{waData.groupUrl ? t('repForm.waGroupBtn') : t('repForm.waBtn')}</span>
                  </a>
                )}
              </div>
            </div>

            <div className="space-y-3">
              {brandGroups.map((group) => (
                <div
                  key={group.brandId}
                  className="rounded-lg border border-slate-200/90 overflow-hidden bg-slate-50/40"
                >
                  <div className="flex items-center justify-between gap-2 bg-slate-100/80 border-b border-slate-200/80 px-3.5 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-teal-800 truncate">{group.brandName}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-[11px] font-mono-num text-slate-600">
                        {t('demand.brandProductCount', { count: group.itemCount })}
                      </span>
                    </div>
                    <span className="font-mono-num font-bold text-slate-800 shrink-0">
                      {t('demand.brandTotalLabel', { total: group.totalQuantity })}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-2.5 text-xs">
                    {group.items.map((item) => (
                      <div
                        key={item.productId}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-3 py-2"
                      >
                        <p className="font-semibold text-slate-900 truncate min-w-0">
                          {resolveSubmissionItemProductName(item, productsById, language)}
                        </p>
                        <span className="font-mono-num font-bold text-slate-900 shrink-0">
                          {item.quantity} {item.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
              <span>
                {sub.note ? t('repOrders.notePrefix', { note: sub.note }) : t('app.withoutNote')}
              </span>
              <span className="font-mono-num font-semibold text-slate-800">
                {t('repOrders.totalSummary', {
                  total: sub.totalQuantity,
                  count: sub.itemCount,
                })}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
