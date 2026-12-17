import { useEffect, useMemo, useState } from 'react';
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
  Lock,
  Minus,
  Plus,
  Save,
  Search,
  MessageCircle,
  Copy,
  Check,
  AlertCircle,
  MapPin,
  FilePlus2,
  Pencil,
  Trash2,
  Share2,
  ExternalLink,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { deleteSubmissionWithAuditLogs } from '../../lib/submissions';
import {
  buildWhatsAppGroupMessage,
  buildWhatsAppShareData,
  createProductsByIdMap,
  formatDateTimeDisplay,
  getLocalizedProductName,
  getSubmissionStatusClass,
  getSubmissionStatusLabel,
  getTodayDateStr,
  getTomorrowDateStr,
  groupSubmissionItemsByBrand,
  matchesProductSearch,
  normalizeWhatsAppGroupLink,
  resolveSubmissionItemProductName,
  sortSubmissionItemsByBrand,
} from '../../lib/utils';
import {
  buildDirectPasteWhatsAppTarget,
  copyTextToClipboard,
  openWhatsAppDestination,
  resolveWhatsAppDesignConfig,
} from '../../lib/whatsappTemplate';
import { triggerOrderPushNotification } from '../../lib/backgroundPush';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogoThumb, ProductImageDisplay } from '../CatalogMedia';
import {
  getLocalizedProductTypeLabel,
  getLocalizedProductTypeName,
  getProductTypeSearchCandidates,
  resolveProductTypes,
} from '../../lib/productTypes';
import {
  BLUEPRINT_LIMITS,
  type Brand,
  type City,
  type DailyPeriod,
  type GlobalSettings,
  type Product,
  type Representative,
  type Submission,
  type SubmissionItem,
} from '../../types/domain';

interface RepDemandFormProps {
  repProfile: Representative;
  workingDate: string;
  onChangeWorkingDate: (date: string) => void;
  initialSubmissionId?: string | null;
  onClearInitialSubmission?: () => void;
  brands: Brand[];
  products: Product[];
  cities: City[];
  settings: GlobalSettings | null;
  isScheduleClosed?: boolean;
  scheduleOpenTime?: string;
  scheduleCloseTime?: string;
}

export function RepDemandForm({
  repProfile,
  workingDate,
  onChangeWorkingDate,
  initialSubmissionId,
  onClearInitialSubmission,
  brands,
  products,
  cities,
  settings,
  isScheduleClosed = false,
  scheduleOpenTime = '14:00',
  scheduleCloseTime = '22:30',
}: RepDemandFormProps) {
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const { showToast } = useToast();

  const [allRepSubmissions, setAllRepSubmissions] = useState<Submission[]>([]);
  const [activeSubmissionId, setActiveSubmissionId] = useState<string | null>(null);
  const [selectedCityId, setSelectedCityId] = useState<string>('');
  const [dailyPeriod, setDailyPeriod] = useState<DailyPeriod | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [activeBrandFilter, setActiveBrandFilter] = useState('all');
  const [activeTypeFilter, setActiveTypeFilter] = useState('all');
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [autoSendStatus, setAutoSendStatus] = useState<
    'idle' | 'sending' | 'webhook_sent' | 'webhook_failed' | 'copied_ready'
  >('idle');
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [deletingSubId, setDeletingSubId] = useState<string | null>(null);

  const assignedCityList = useMemo(() => {
    const allowedIds = new Set(repProfile.assignedCities ?? []);
    return cities.filter((c) => c.isActive && allowedIds.has(c.id));
  }, [cities, repProfile.assignedCities]);

  const assignedBrandIds = useMemo(
    () => new Set(repProfile.assignedBrands ?? []),
    [repProfile.assignedBrands]
  );

  const assignedBrandList = useMemo(
    () => brands.filter((b) => b.isActive && assignedBrandIds.has(b.id)),
    [brands, assignedBrandIds]
  );

  const productsById = useMemo(() => createProductsByIdMap(products), [products]);
  const productTypes = useMemo(() => resolveProductTypes(settings), [settings]);

  const visibleProducts = useMemo(
    () => products.filter((p) => p.isActive && assignedBrandIds.has(p.brandId)),
    [products, assignedBrandIds]
  );

  useEffect(() => {
    if (
      activeBrandFilter !== 'all' &&
      !assignedBrandList.some((b) => b.id === activeBrandFilter)
    ) {
      setActiveBrandFilter('all');
    }
  }, [assignedBrandList, activeBrandFilter]);

  // Keep selectedCityId pointing to a valid assigned city when list loads
  useEffect(() => {
    if (assignedCityList.length === 0) {
      setSelectedCityId('');
      return;
    }
    setSelectedCityId((prev) =>
      prev && assignedCityList.some((c) => c.id === prev) ? prev : assignedCityList[0].id
    );
  }, [assignedCityList]);

  // Subscribe to rep's submissions (sorted client-side to avoid composite index)
  useEffect(() => {
    const q = query(
      collection(db, 'submissions'),
      where('repId', '==', repProfile.uid),
      limit(150)
    );
    const unsubSub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
          .sort((a, b) => {
            const ta = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
            const tb = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setAllRepSubmissions(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'submissions')
    );

    return () => unsubSub();
  }, [repProfile.uid]);

  useEffect(() => {
    const unsubPeriod = onSnapshot(
      doc(db, 'daily_periods', workingDate),
      (snap) => {
        setDailyPeriod(snap.exists() ? (snap.data() as DailyPeriod) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `daily_periods/${workingDate}`)
    );
    return () => unsubPeriod();
  }, [workingDate]);

  const dateSubmissions = useMemo(
    () => allRepSubmissions.filter((s) => s.workingDate === workingDate),
    [allRepSubmissions, workingDate]
  );

  const activeSubmission = useMemo(
    () => dateSubmissions.find((s) => s.id === activeSubmissionId) ?? null,
    [dateSubmissions, activeSubmissionId]
  );

  const loadSubmissionIntoForm = (sub: Submission) => {
    setActiveSubmissionId(sub.id);
    if (sub.cityId && assignedCityList.some((c) => c.id === sub.cityId)) {
      setSelectedCityId(sub.cityId);
    }
    const nextMap: Record<string, string> = {};
    for (const item of sub.items) {
      nextMap[item.productId] = String(item.quantity);
    }
    setQuantities(nextMap);
    setNote(sub.note || '');
    setJustSaved(false);
    setAutoSendStatus('idle');
  };

  const startNewOrder = () => {
    setActiveSubmissionId(null);
    setQuantities({});
    setNote('');
    setJustSaved(false);
    setAutoSendStatus('idle');
    if (assignedCityList.length > 0 && !assignedCityList.some((c) => c.id === selectedCityId)) {
      setSelectedCityId(assignedCityList[0].id);
    }
  };

  // Reset form when workingDate changes (unless initialSubmissionId requests a specific order)
  useEffect(() => {
    if (initialSubmissionId) {
      const target = allRepSubmissions.find((s) => s.id === initialSubmissionId);
      if (target) {
        loadSubmissionIntoForm(target);
        onClearInitialSubmission?.();
        return;
      }
    }
    setActiveSubmissionId(null);
    setQuantities({});
    setNote('');
    setJustSaved(false);
    setAutoSendStatus('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workingDate, initialSubmissionId]);

  const isPeriodClosed = dailyPeriod?.isClosed ?? false;
  const isWindowClosed = Boolean(isScheduleClosed);
  const isSubmissionLocked =
    activeSubmission?.status === 'approved' || activeSubmission?.status === 'locked';
  const noAssignedCities = assignedCityList.length === 0;
  const noAssignedBrands = assignedBrandList.length === 0;
  const isReadOnly =
    isPeriodClosed || isWindowClosed || isSubmissionLocked || noAssignedCities || noAssignedBrands;

  const groupedBrands = useMemo(() => {
    return assignedBrandList
      .filter((b) => (activeBrandFilter === 'all' ? true : b.id === activeBrandFilter))
      .map((brand) => {
        const brandProducts = visibleProducts.filter((p) => {
          if (p.brandId !== brand.id) return false;
          if (activeTypeFilter !== 'all' && (p.productType || '') !== activeTypeFilter) {
            return false;
          }
          return matchesProductSearch(
            p,
            search,
            '',
            brand.name,
            getProductTypeSearchCandidates(p.productType, productTypes)
          );
        });
        return { brand, products: brandProducts };
      })
      .filter((g) => g.products.length > 0);
  }, [assignedBrandList, visibleProducts, activeBrandFilter, activeTypeFilter, search, productTypes]);

  const setProductQty = (productId: string, rawValue: string) => {
    if (isReadOnly) return;
    if (rawValue === '') {
      setQuantities((prev) => {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      });
      return;
    }
    const sanitized = rawValue.replace(/[^0-9.]/g, '');
    const parsed = Number(sanitized);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    if (parsed > BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY) return;

    if (parsed === 0 && !sanitized.includes('.')) {
      setQuantities((prev) => {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      });
      return;
    }

    setQuantities((prev) => ({ ...prev, [productId]: sanitized }));
  };

  const stepProductQty = (productId: string, delta: number) => {
    if (isReadOnly) return;
    const current = Number(quantities[productId] || 0);
    const next = Math.max(0, Math.min(BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY, current + delta));
    if (next <= 0) {
      setQuantities((prev) => {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      });
    } else {
      setQuantities((prev) => ({ ...prev, [productId]: String(next) }));
    }
  };

  const selectedItems = useMemo(() => {
    const productMap = new Map(visibleProducts.map((p) => [p.id, p]));
    const list: SubmissionItem[] = [];

    for (const [productId, raw] of Object.entries(quantities)) {
      const qty = Number(raw);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const prod = productMap.get(productId);
      if (prod) {
        list.push({
          productId: prod.id,
          productName: prod.name,
          brandId: prod.brandId,
          brandName: prod.brandName,
          unit: prod.unit,
          quantity: qty,
        });
      } else if (activeSubmission) {
        const prevItem = activeSubmission.items.find(
          (i) => i.productId === productId && assignedBrandIds.has(i.brandId)
        );
        if (prevItem) {
          list.push({ ...prevItem, quantity: qty });
        }
      }
    }
    return sortSubmissionItemsByBrand(list, {
      brands,
      productsById,
      lang: language,
    });
  }, [quantities, visibleProducts, activeSubmission, assignedBrandIds, brands, productsById, language]);

  const totalUnits = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.quantity, 0),
    [selectedItems]
  );

  const selectedCity = assignedCityList.find((c) => c.id === selectedCityId) ?? null;

  const handleSaveSubmission = async () => {
    if (isPeriodClosed || isWindowClosed || isSubmissionLocked) {
      showToast({
        type: 'error',
        title: t('repForm.toastClosedTitle'),
        description: isWindowClosed
          ? t('schedule.repLockedNotice', {
              openTime: scheduleOpenTime,
              closeTime: scheduleCloseTime,
            })
          : t('repForm.toastClosedDesc'),
      });
      return;
    }

    if (!selectedCity) {
      showToast({
        type: 'error',
        title: t('repForm.toastNoCityTitle'),
        description: t('repForm.toastNoCityDesc'),
      });
      return;
    }

    if (selectedItems.length === 0) {
      showToast({
        type: 'error',
        title: t('repForm.toastNoItemsTitle'),
        description: t('repForm.toastNoItemsDesc'),
      });
      return;
    }

    if (selectedItems.length > BLUEPRINT_LIMITS.MAX_SUBMISSION_ITEMS) {
      showToast({
        type: 'error',
        title: t('repForm.toastTooManyTitle'),
        description: t('repForm.toastTooManyDesc', {
          max: BLUEPRINT_LIMITS.MAX_SUBMISSION_ITEMS,
        }),
      });
      return;
    }

    setSaving(true);
    try {
      const cleanNote = note.trim().slice(0, BLUEPRINT_LIMITS.NOTES_MAX);
      const waDesign = resolveWhatsAppDesignConfig(settings, language);
      const groupMessage = buildWhatsAppGroupMessage(
        {
          workingDate,
          cityName: selectedCity.name,
          repName: repProfile.fullName,
          repUsername: repProfile.username,
          status: activeSubmission ? 'updated' : 'submitted',
          items: selectedItems,
          note: cleanNote,
        },
        language,
        productsById,
        settings,
        settings?.companyName || t('app.name'),
        brands
      );

      // Copy synchronously inside the click user-gesture before async Firestore commit
      // so mobile browsers (iOS Safari, Android Chrome) and embedded iframes reliably allow clipboard access.
      let copiedEarly = false;
      if (waDesign.autoSendMode !== 'off') {
        copiedEarly = await copyTextToClipboard(groupMessage);
      }

      const batch = writeBatch(db);
      const subRef = activeSubmission
        ? doc(db, 'submissions', activeSubmission.id)
        : doc(collection(db, 'submissions'));
      const logRef = doc(collection(db, 'submissions', subRef.id, 'audit_logs'));
      const notifRef = doc(collection(db, 'notifications'));

      if (activeSubmission) {
        batch.update(subRef, {
          repName: repProfile.fullName,
          repUsername: repProfile.username,
          cityId: selectedCity.id,
          cityName: selectedCity.name,
          status: 'updated',
          items: selectedItems,
          totalQuantity: totalUnits,
          itemCount: selectedItems.length,
          note: cleanNote,
          updatedAt: serverTimestamp(),
        });
        batch.set(logRef, {
          action: 'updated',
          actorId: repProfile.uid,
          actorName: repProfile.fullName,
          actorRole: 'rep',
          itemCount: selectedItems.length,
          totalQuantity: totalUnits,
          summary: t('repForm.auditUpdated', {
            city: selectedCity.name,
            count: selectedItems.length,
            total: totalUnits,
          }),
          timestamp: serverTimestamp(),
        });
      } else {
        batch.set(subRef, {
          repId: repProfile.uid,
          repName: repProfile.fullName,
          repUsername: repProfile.username,
          cityId: selectedCity.id,
          cityName: selectedCity.name,
          workingDate,
          status: 'submitted',
          items: selectedItems,
          totalQuantity: totalUnits,
          itemCount: selectedItems.length,
          note: cleanNote,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(logRef, {
          action: 'created',
          actorId: repProfile.uid,
          actorName: repProfile.fullName,
          actorRole: 'rep',
          itemCount: selectedItems.length,
          totalQuantity: totalUnits,
          summary: t('repForm.auditCreated', {
            city: selectedCity.name,
            count: selectedItems.length,
            total: totalUnits,
          }),
          timestamp: serverTimestamp(),
        });
      }

      const notifMessage = (
        activeSubmission
          ? t('notif.repUpdatedOrder', {
              repName: repProfile.fullName,
              cityName: selectedCity.name,
            })
          : t('notif.repNewOrder', {
              repName: repProfile.fullName,
              cityName: selectedCity.name,
            })
      ).slice(0, 240);

      batch.set(notifRef, {
        type: activeSubmission ? 'updated_submission' : 'new_submission',
        repId: repProfile.uid,
        repName: repProfile.fullName,
        cityId: selectedCity.id,
        cityName: selectedCity.name,
        workingDate,
        submissionId: subRef.id,
        itemCount: selectedItems.length,
        totalQuantity: totalUnits,
        message: notifMessage,
        readBy: [],
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setActiveSubmissionId(subRef.id);
      setJustSaved(true);

      if (user) {
        void triggerOrderPushNotification({
          user,
          eventType: activeSubmission ? 'updated_submission' : 'new_submission',
          cityName: selectedCity.name,
          repName: repProfile.fullName,
          itemCount: selectedItems.length,
          totalQuantity: totalUnits,
          submissionId: subRef.id,
        });
      }

      if (waDesign.autoSendMode !== 'off') {
        const copiedOk = copiedEarly || (await copyTextToClipboard(groupMessage));
        if (copiedOk) {
          setCopiedMsg(true);
          setTimeout(() => setCopiedMsg(false), 3000);
        }
      }

      const effectiveGroupUrl =
        normalizeWhatsAppGroupLink(repProfile.whatsappGroupLink) ??
        normalizeWhatsAppGroupLink(settings?.whatsappDefaultGroupLink);
      const prefilledTextUrl = `https://wa.me/?text=${encodeURIComponent(groupMessage)}`;
      const webhookUrl = normalizeWhatsAppGroupLink(settings?.whatsappWebhookUrl);

      if (webhookUrl && waDesign.autoSendMode !== 'off') {
        setAutoSendStatus('sending');
        try {
          const res = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              event: activeSubmission ? 'order_updated' : 'order_created',
              submissionId: subRef.id,
              workingDate,
              cityId: selectedCity.id,
              cityName: selectedCity.name,
              repId: repProfile.uid,
              repName: repProfile.fullName,
              repUsername: repProfile.username,
              whatsappGroupLink: effectiveGroupUrl ?? '',
              items: selectedItems,
              totalQuantity: totalUnits,
              itemCount: selectedItems.length,
              note: cleanNote,
              message: groupMessage,
            }),
          });
          if (res.ok) {
            setAutoSendStatus('webhook_sent');
            showToast({
              type: 'success',
              title: t('repForm.toastSavedWebhookTitle'),
              description: t('repForm.toastSavedWebhookDesc', { city: selectedCity.name }),
            });
          } else {
            setAutoSendStatus('webhook_failed');
            showToast({
              type: 'info',
              title: activeSubmission
                ? t('repForm.toastUpdatedFallbackTitle')
                : t('repForm.toastSavedFallbackTitle'),
              description: t('repForm.toastWebhookBadStatusDesc'),
            });
          }
        } catch {
          setAutoSendStatus('webhook_failed');
          showToast({
            type: 'info',
            title: activeSubmission
              ? t('repForm.toastUpdatedFallbackTitle')
              : t('repForm.toastSavedFallbackTitle'),
            description: t('repForm.toastWebhookNetworkDesc'),
          });
        }
      } else if (waDesign.autoSendMode === 'auto_group') {
        setAutoSendStatus('copied_ready');
        showToast({
          type: 'success',
          title: activeSubmission
            ? t('repForm.toastUpdatedCopiedTitle')
            : t('repForm.toastSavedCopiedTitle'),
          description: effectiveGroupUrl
            ? t('repForm.toastOpenGroupDesc')
            : t('repForm.autoPrefilledToastDesc'),
        });
        openWhatsAppDestination(effectiveGroupUrl ?? prefilledTextUrl);
      } else if (waDesign.autoSendMode === 'auto_prefilled') {
        setAutoSendStatus('copied_ready');
        showToast({
          type: 'success',
          title: activeSubmission
            ? t('repForm.toastUpdatedCopiedTitle')
            : t('repForm.toastSavedCopiedTitle'),
          description: t('repForm.autoPrefilledToastDesc'),
        });
        openWhatsAppDestination(prefilledTextUrl);
      } else if (waDesign.autoSendMode === 'auto_group_paste') {
        const directTarget = buildDirectPasteWhatsAppTarget(
          effectiveGroupUrl,
          settings?.adminWhatsappNumber,
          groupMessage
        );
        setAutoSendStatus('copied_ready');
        showToast({
          type: 'success',
          title: activeSubmission
            ? t('repForm.toastUpdatedCopiedTitle')
            : t('repForm.toastSavedCopiedTitle'),
          description:
            directTarget.kind === 'direct_chat_prefilled'
              ? t('repForm.autoGroupPasteDirectToastDesc')
              : t('repForm.autoGroupPasteToastDesc'),
        });
        openWhatsAppDestination(directTarget.url);
      } else if (waDesign.autoSendMode === 'copy_only') {
        setAutoSendStatus('copied_ready');
        showToast({
          type: 'success',
          title: activeSubmission
            ? t('repForm.toastUpdatedCopiedTitle')
            : t('repForm.toastSavedCopiedTitle'),
          description: t('repForm.autoCopyOnlyToastDesc'),
        });
      } else {
        setAutoSendStatus('idle');
        showToast({
          type: 'success',
          title: activeSubmission
            ? t('repForm.toastUpdatedFallbackTitle')
            : t('repForm.toastSavedFallbackTitle'),
          description: t('repForm.autoSendOffToastDesc', { city: selectedCity.name }),
        });
      }
    } catch (err) {
      handleFirestoreError(
        err,
        activeSubmission ? OperationType.UPDATE : OperationType.CREATE,
        'submissions'
      );
    } finally {
      setSaving(false);
    }
  };

  const activeAutoSendMode = useMemo(
    () => resolveWhatsAppDesignConfig(settings, language).autoSendMode,
    [settings, language]
  );

  const whatsappData = useMemo(() => {
    if (!activeSubmission) return null;
    return buildWhatsAppShareData(
      activeSubmission,
      settings?.adminWhatsappNumber ?? '',
      settings?.companyName || t('app.name'),
      repProfile.whatsappGroupLink,
      language,
      productsById,
      settings,
      brands
    );
  }, [activeSubmission, settings, repProfile.whatsappGroupLink, language, productsById, brands, t]);

  const handleCopyMessage = async (textOverride?: string, notifyOnSuccess = false) => {
    const textToCopy = textOverride ?? whatsappData?.message;
    if (!textToCopy) return;
    const ok = await copyTextToClipboard(textToCopy);
    if (ok) {
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 2500);
      if (notifyOnSuccess) {
        showToast({
          type: 'success',
          title: t('repForm.toastCopiedTitle'),
          description: t('repForm.toastCopiedDesc'),
        });
      }
    }
  };

  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleWebShare = async () => {
    if (!whatsappData) return;
    try {
      await navigator.share({
        title: t('repForm.webShareTitle', { city: activeSubmission?.cityName ?? '' }),
        text: whatsappData.message,
      });
    } catch {
      // user cancelled or share unavailable
    }
  };

  const handleDeleteSubmission = async (sub: Submission) => {
    if (isPeriodClosed || isWindowClosed || sub.status === 'approved' || sub.status === 'locked') {
      showToast({
        type: 'error',
        title: t('repForm.toastDeleteForbiddenTitle'),
        description: isWindowClosed
          ? t('schedule.repLockedNotice', {
              openTime: scheduleOpenTime,
              closeTime: scheduleCloseTime,
            })
          : t('repForm.toastDeleteForbiddenDesc'),
      });
      return;
    }
    setDeletingSubId(sub.id);
    try {
      await deleteSubmissionWithAuditLogs(sub.id);
      setConfirmDeleteSubId(null);
      if (sub.id === activeSubmissionId) {
        setActiveSubmissionId(null);
        setQuantities({});
        setNote('');
        setJustSaved(false);
      }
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

  return (
    <div className="space-y-5 pb-24">
      {/* Working Date, City Combo Box & Period Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <Calendar className="h-4 w-4 text-slate-500" />
            <label htmlFor="rep-working-date" className="text-sm font-bold text-slate-900">
              {t('repForm.workingDateLabel')}
            </label>
            <input
              id="rep-working-date"
              type="date"
              dir="ltr"
              value={workingDate}
              onChange={(e) => e.target.value && onChangeWorkingDate(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono-num"
            />
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => onChangeWorkingDate(getTomorrowDateStr())}
                className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  workingDate === getTomorrowDateStr()
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {t('app.tomorrow')}
              </button>
              <button
                type="button"
                onClick={() => onChangeWorkingDate(getTodayDateStr())}
                className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  workingDate === getTodayDateStr()
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {t('app.today')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <MapPin className="h-4 w-4 text-teal-700 shrink-0" />
            <label htmlFor="rep-city-select" className="text-xs sm:text-sm font-bold text-slate-900">
              {t('repForm.cityLabel')}
            </label>
            <select
              id="rep-city-select"
              disabled={isPeriodClosed || isWindowClosed || isSubmissionLocked || noAssignedCities}
              value={selectedCityId}
              onChange={(e) => setSelectedCityId(e.target.value)}
              className="min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 focus:border-teal-600 focus:outline-none disabled:bg-slate-100"
            >
              {assignedCityList.length === 0 ? (
                <option value="">{t('repForm.noAssignedCitiesOption')}</option>
              ) : (
                assignedCityList.map((city) => (
                  <option key={city.id} value={city.id}>
                    {city.name}
                  </option>
                ))
              )}
            </select>

            {activeSubmission && (
              <div className="flex items-center gap-2 text-xs">
                <span
                  className={`rounded border px-2 py-0.5 font-medium ${getSubmissionStatusClass(activeSubmission.status)}`}
                >
                  {getSubmissionStatusLabel(activeSubmission.status, language)}
                </span>
                <span className="text-slate-500 font-mono-num">
                  {formatDateTimeDisplay(
                    activeSubmission.updatedAt ?? activeSubmission.createdAt
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        {noAssignedCities ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="font-semibold">
              {t('repForm.noAssignedCitiesWarning')}
            </p>
          </div>
        ) : noAssignedBrands ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="font-semibold">
              {t('repForm.noAssignedBrandsWarning')}
            </p>
          </div>
        ) : isPeriodClosed || isWindowClosed || isSubmissionLocked ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
            <Lock className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                {isPeriodClosed
                  ? t('repForm.periodClosedNotice')
                  : isWindowClosed
                    ? t('schedule.repLockedNotice', {
                        openTime: scheduleOpenTime,
                        closeTime: scheduleCloseTime,
                      })
                    : t('repForm.submissionLockedNotice')}
              </p>
              {dailyPeriod?.note && (
                <p className="mt-1">{t('repForm.adminNotePrefix', { note: dailyPeriod.note })}</p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            {t('repForm.instructions')}
          </p>
        )}
      </div>

      {/* Saved Submissions for Selected Date (Allows Multiple Submissions on Same Date) */}
      {dateSubmissions.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              {t('repForm.savedOrdersForDate')}{' '}
              <span className="font-mono-num">{workingDate}</span> ({dateSubmissions.length})
            </h2>
            {!isPeriodClosed && !isWindowClosed && !noAssignedCities && !noAssignedBrands && (
              <button
                type="button"
                onClick={startNewOrder}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeSubmissionId === null
                    ? 'bg-slate-900 text-white'
                    : 'border border-teal-600 bg-teal-50 text-teal-800 hover:bg-teal-100'
                }`}
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                <span>{t('repForm.newOrderSameDate')}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {dateSubmissions.map((sub) => {
              const isEditingThis = sub.id === activeSubmissionId;
              const subWa = buildWhatsAppShareData(
                sub,
                settings?.adminWhatsappNumber ?? '',
                settings?.companyName || t('app.name'),
                repProfile.whatsappGroupLink,
                language,
                productsById,
                settings,
                brands
              );
              const subBrandGroups = groupSubmissionItemsByBrand(sub.items, {
                brands,
                productsById,
                lang: language,
              });
              return (
                <div
                  key={sub.id}
                  className={`rounded-lg border p-3 flex flex-col justify-between gap-2.5 transition-colors ${
                    isEditingThis
                      ? 'border-teal-600 bg-teal-50/40'
                      : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {sub.cityName
                          ? t('repOrders.cityPrefix', { city: sub.cityName })
                          : t('repForm.noCity')}
                      </p>
                      <p className="text-xs text-slate-500 font-mono-num mt-0.5">
                        {t('repForm.itemSummaryLine', {
                          itemCount: sub.itemCount,
                          total: sub.totalQuantity,
                        })}
                      </p>
                    </div>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[11px] font-medium shrink-0 ${getSubmissionStatusClass(sub.status)}`}
                    >
                      {getSubmissionStatusLabel(sub.status, language)}
                    </span>
                  </div>

                  <div className="space-y-2 border-t border-slate-200/70 pt-2 max-h-40 overflow-y-auto">
                    {subBrandGroups.map((group) => (
                      <div
                        key={group.brandId}
                        className="rounded-md border border-slate-200/80 bg-white overflow-hidden"
                      >
                        <div className="flex items-center justify-between gap-2 bg-slate-100/80 px-2 py-1 border-b border-slate-200/70">
                          <span className="text-[11px] font-bold text-teal-800 truncate">
                            {group.brandName}
                          </span>
                          <span className="text-[10px] font-mono-num font-bold text-slate-600 shrink-0">
                            {group.totalQuantity}
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100 px-2 py-1">
                          {group.items.map((item) => (
                            <div
                              key={item.productId}
                              className="flex items-center justify-between gap-2 py-0.5 text-[11px]"
                            >
                              <span className="min-w-0 truncate font-medium text-slate-800">
                                {resolveSubmissionItemProductName(item, productsById, language)}
                              </span>
                              <span className="font-mono-num font-bold text-slate-900 shrink-0">
                                {item.quantity} {item.unit}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                    <span className="text-[11px] text-slate-500 font-mono-num">
                      {formatDateTimeDisplay(sub.updatedAt ?? sub.createdAt)}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => loadSubmissionIntoForm(sub)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                        <span>{isEditingThis ? t('repForm.currentlyEditing') : t('app.edit')}</span>
                      </button>
                      {!isPeriodClosed && !isWindowClosed && sub.status !== 'approved' && sub.status !== 'locked' &&
                        (confirmDeleteSubId === sub.id ? (
                          <div className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5">
                            <button
                              type="button"
                              disabled={deletingSubId === sub.id}
                              onClick={() => void handleDeleteSubmission(sub)}
                              className="rounded bg-rose-700 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                            >
                              {deletingSubId === sub.id ? '...' : t('app.yes')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSubId(null)}
                              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 cursor-pointer"
                            >
                              {t('app.no')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSubId(sub.id)}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{t('app.delete')}</span>
                          </button>
                        ))}
                      {subWa.url && (
                        <a
                          href={subWa.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => void handleCopyMessage(subWa.message, Boolean(subWa.groupUrl))}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          <MessageCircle className="h-3 w-3" />
                          <span>{subWa.groupUrl ? t('repForm.waGroupBtn') : t('repForm.waBtn')}</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* WhatsApp Group Share Box (Displayed whenever active/saved submission is selected) */}
      {activeSubmission && whatsappData && (
        <div
          className={`rounded-xl border p-5 transition-colors ${
            justSaved
              ? 'border-emerald-300 bg-emerald-50/70'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                <MessageCircle className="h-5 w-5 text-emerald-600" />
                <span>
                  {t('repForm.waShareTitle', {
                    city: activeSubmission.cityName
                      ? t('repForm.waShareCityPart', { city: activeSubmission.cityName })
                      : '',
                  })}
                </span>
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {t('repForm.waShareSummaryPrefix', { itemCount: activeSubmission.itemCount })}{' '}
                <span className="font-mono-num font-semibold">{activeSubmission.totalQuantity}</span>).
              </p>
              {autoSendStatus === 'sending' ? (
                <p className="text-xs text-teal-800 font-semibold">
                  {t('repForm.autoSendSending')}
                </p>
              ) : autoSendStatus === 'webhook_sent' ? (
                <p className="text-xs text-emerald-800 font-bold">
                  {t('repForm.autoSendSuccess')}
                </p>
              ) : autoSendStatus === 'webhook_failed' ? (
                <p className="text-xs text-amber-800 font-semibold">
                  {t('repForm.autoSendFailed')}
                </p>
              ) : (
                <p className="text-xs text-amber-800 font-medium leading-relaxed">
                  {activeAutoSendMode === 'auto_group_paste'
                    ? t('repForm.autoGroupPasteHint')
                    : t('repForm.autoSendCopiedHint')}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {whatsappData.groupUrl ? (
                <a
                  href={whatsappData.groupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void handleCopyMessage(whatsappData.message, true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>{t('repForm.openWaGroupCopied')}</span>
                </a>
              ) : (
                <div className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>{t('repForm.noWaGroupAssigned')}</span>
                </div>
              )}

              <a
                href={whatsappData.prefilledTextUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
              >
                <MessageCircle className="h-4 w-4" />
                <span>{t('repForm.sendPrefilledNoCopy')}</span>
              </a>

              <button
                type="button"
                onClick={() => void handleCopyMessage(whatsappData.message, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                {copiedMsg ? (
                  <Check className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                <span>{copiedMsg ? t('repForm.msgCopiedBtn') : t('repForm.copyMsgBtn')}</span>
              </button>

              {canWebShare && (
                <button
                  type="button"
                  onClick={() => void handleWebShare()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer whitespace-nowrap"
                >
                  <Share2 className="h-4 w-4" />
                  <span>{t('repForm.quickShareBtn')}</span>
                </button>
              )}

              {whatsappData.directUrl && (
                <a
                  href={whatsappData.directUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <MessageCircle className="h-4 w-4 text-emerald-600" />
                  <span>{t('repForm.toAdminWaBtn')}</span>
                </a>
              )}
            </div>
          </div>

          <details open={justSaved} className="mt-3 pt-3 border-t border-slate-200/80">
            <summary className="text-xs font-semibold text-slate-600 cursor-pointer hover:text-slate-900">
              {t('repForm.previewSummary')}
            </summary>
            <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-800 font-sans leading-relaxed">
              {whatsappData.message}
            </pre>
          </details>
        </div>
      )}

      {/* Search & Brand Filter */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('repForm.searchPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white pr-9 pl-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
          <select
            value={activeBrandFilter}
            onChange={(e) => setActiveBrandFilter(e.target.value)}
            aria-label={t('editModal.brandFilterAria')}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-800 focus:border-teal-600 focus:outline-none"
          >
            <option value="all">
              {t('repForm.allAssignedBrandsOption', { count: assignedBrandList.length })}
            </option>
            {assignedBrandList.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            value={activeTypeFilter}
            onChange={(e) => setActiveTypeFilter(e.target.value)}
            aria-label={t('products.filterByTypeAria')}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-800 focus:border-teal-600 focus:outline-none"
          >
            <option value="all">{t('products.allTypesOption')}</option>
            {productTypes.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {getLocalizedProductTypeLabel(opt, language)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setActiveTypeFilter('all')}
            className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTypeFilter === 'all'
                ? 'border-teal-700 bg-teal-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t('products.allTypesOption')}
          </button>
          {productTypes.map((opt) => {
            const isActive = activeTypeFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setActiveTypeFilter(opt.key)}
                className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {getLocalizedProductTypeLabel(opt, language)}
              </button>
            );
          })}
        </div>

        {assignedBrandList.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setActiveBrandFilter('all')}
              className={`shrink-0 inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                activeBrandFilter === 'all'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{t('app.allBrands')}</span>
            </button>
            {assignedBrandList.map((b) => {
              const isActive = activeBrandFilter === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setActiveBrandFilter(b.id)}
                  className={`shrink-0 inline-flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'border-teal-700 bg-teal-50 text-teal-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <BrandLogoThumb src={b.logoUrl} name={b.name} size="xs" />
                  <span>{b.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Product Catalog Grid Grouped by Brand */}
      {groupedBrands.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          {noAssignedBrands
            ? t('repForm.noBrandsEmpty')
            : t('repForm.noProductsEmpty')}
        </div>
      ) : (
        <div className="space-y-5">
          {groupedBrands.map(({ brand, products: brandProducts }) => {
            const brandSelectedCount = brandProducts.filter(
              (p) => Number(quantities[p.id] || 0) > 0
            ).length;

            return (
              <section
                key={brand.id}
                className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
              >
                <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 sm:px-5 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <BrandLogoThumb src={brand.logoUrl} name={brand.name} size="md" />
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                        {brand.name}
                      </h3>
                      <p className="text-xs text-slate-500 font-mono-num">
                        {t('brands.productsCountCell', { count: brandProducts.length })}
                      </p>
                    </div>
                  </div>
                  {brandSelectedCount > 0 && (
                    <span className="text-xs font-bold text-teal-700 font-mono-num shrink-0">
                      {t('repForm.selectedCountBadge', { count: brandSelectedCount })}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 min-[400px]:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3.5 sm:gap-4 lg:gap-2.5 p-3.5 sm:p-5 lg:p-3 bg-slate-50/40">
                  {brandProducts.map((product) => {
                    const rawVal = quantities[product.id] ?? '';
                    const numVal = Number(rawVal || 0);
                    const isSelected = numVal > 0;
                    const displayName = getLocalizedProductName(product, language);

                    return (
                      <article
                        key={product.id}
                        className={`group flex flex-col justify-between rounded-2xl lg:rounded-xl border bg-white overflow-hidden transition-all duration-150 ${
                          isSelected
                            ? 'border-teal-600 ring-2 ring-teal-600/20'
                            : 'border-slate-200 hover:border-slate-300 hover:shadow-sm'
                        }`}
                      >
                        <ProductImageDisplay
                          src={product.imageUrl}
                          alt={displayName}
                          brandLogoUrl={brand.logoUrl}
                          brandName={brand.name}
                          variant="card"
                        />

                        <div className="flex-1 flex flex-col justify-between gap-3 lg:gap-2 p-3 sm:p-3.5 lg:p-2">
                          <div className="space-y-1.5 lg:space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-1.5 lg:gap-x-1 gap-y-0.5 text-[11px] lg:text-[10px] text-slate-500 min-w-0">
                              <BrandLogoThumb
                                src={brand.logoUrl}
                                name={brand.name}
                                size="xs"
                                className="!h-5 !w-5 lg:!h-4 lg:!w-4 !rounded"
                              />
                              <span className="font-semibold text-teal-800 truncate">
                                {brand.name}
                              </span>
                              {product.productType?.trim() && (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="shrink-0 font-semibold text-slate-800">
                                    {getLocalizedProductTypeName(
                                      product.productType,
                                      language,
                                      productTypes
                                    )}
                                  </span>
                                </>
                              )}
                              <span className="text-slate-300">·</span>
                              <span className="shrink-0 text-slate-600 font-medium">
                                {product.unit}
                              </span>
                            </div>

                            <h4 className="text-sm lg:text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                              {displayName}
                            </h4>
                          </div>

                          <div className="flex items-center gap-1.5 lg:gap-1 pt-1 lg:pt-0.5">
                            <button
                              type="button"
                              disabled={isReadOnly || numVal <= 0}
                              onClick={() => stepProductQty(product.id, -1)}
                              aria-label={t('repForm.decreaseProductAria', { name: displayName })}
                              className="h-11 w-11 lg:h-8 lg:w-8 shrink-0 inline-flex items-center justify-center rounded-xl lg:rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 active:scale-95 disabled:opacity-40 cursor-pointer transition-transform"
                            >
                              <Minus className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                            </button>
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              max={BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY}
                              step="any"
                              dir="ltr"
                              disabled={isReadOnly}
                              value={rawVal}
                              onChange={(e) => setProductQty(product.id, e.target.value)}
                              placeholder="0"
                              aria-label={t('repForm.qtyInputAria', { name: displayName })}
                              className={`h-11 lg:h-8 w-full min-w-0 rounded-xl lg:rounded-lg border px-1.5 lg:px-1 text-center text-sm lg:text-xs font-bold font-mono-num focus:outline-none ${
                                isSelected
                                  ? 'border-teal-600 bg-white text-teal-800'
                                  : 'border-slate-300 bg-white text-slate-900 focus:border-teal-600'
                              }`}
                            />
                            <button
                              type="button"
                              disabled={isReadOnly}
                              onClick={() => stepProductQty(product.id, 1)}
                              aria-label={t('repForm.increaseProductAria', { name: displayName })}
                              className={`h-11 w-11 lg:h-8 lg:w-8 shrink-0 inline-flex items-center justify-center rounded-xl lg:rounded-lg border active:scale-95 disabled:opacity-40 cursor-pointer transition-all ${
                                isSelected
                                  ? 'border-teal-600 bg-teal-600 text-white hover:bg-teal-700'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <Plus className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Optional Note */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <label htmlFor="rep-note" className="block text-xs font-semibold text-slate-700 mb-1.5">
          {t('repForm.noteForAdminLabel')}
        </label>
        <input
          id="rep-note"
          type="text"
          disabled={isReadOnly}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
          placeholder={t('repForm.noteForAdminPlaceholder')}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-50"
        />
      </div>

      {/* Compact Sticky Bottom Action Bar (<= 15% mobile height) */}
      <div className="fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur safe-bottom">
        <div className="w-full flex items-center justify-between gap-3 px-4 sm:px-6 py-3">
          <div className="flex items-center gap-3 text-xs sm:text-sm">
            {selectedCity && (
              <>
                <span className="font-bold text-teal-800 hidden sm:inline">
                  {selectedCity.name}
                </span>
                <span className="text-slate-300 hidden sm:inline">·</span>
              </>
            )}
            <div>
              <span className="text-slate-500">{t('repForm.typesShort')} </span>
              <strong className="font-mono-num text-slate-900">{selectedItems.length}</strong>
            </div>
            <span className="text-slate-300">·</span>
            <div>
              <span className="text-slate-500">{t('repForm.totalQtyShort')} </span>
              <strong className="font-mono-num text-teal-700">{totalUnits}</strong>
            </div>
          </div>

          <button
            type="button"
            disabled={isReadOnly || saving || selectedItems.length === 0 || !selectedCity}
            onClick={handleSaveSubmission}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Save className="h-4 w-4" />
            <span>
              {saving
                ? t('repForm.savingAndSending')
                : activeSubmission
                  ? t('repForm.submitUpdateAndSend')
                  : t('repForm.submitSaveAndSend')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
