import { useMemo, useState, type FormEvent } from 'react';
import {
  collection,
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { Minus, Plus, Save, Trash2, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  createProductsByIdMap,
  getLocalizedProductName,
  getSubmissionStatusLabel,
  groupSubmissionItemsByBrand,
  resolveSubmissionItemProductName,
  sortSubmissionItemsByBrand,
} from '../../lib/utils';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import {
  BLUEPRINT_LIMITS,
  type Brand,
  type City,
  type Product,
  type Submission,
  type SubmissionItem,
  type SubmissionStatus,
} from '../../types/domain';

interface AdminSubmissionEditModalProps {
  submission: Submission;
  brands: Brand[];
  products: Product[];
  cities: City[];
  onClose: () => void;
}

export function AdminSubmissionEditModal({
  submission,
  brands,
  products,
  cities,
  onClose,
}: AdminSubmissionEditModalProps) {
  const { user, adminProfile } = useAuth();
  const { language, locale, t } = useLanguage();
  const { showToast } = useToast();
  const productsById = useMemo(() => createProductsByIdMap(products), [products]);

  const [items, setItems] = useState<SubmissionItem[]>(() =>
    submission.items.map((item) => ({ ...item }))
  );
  const [cityId, setCityId] = useState<string>(submission.cityId ?? '');
  const [status, setStatus] = useState<SubmissionStatus>(submission.status);
  const [note, setNote] = useState<string>(submission.note ?? '');
  const [saving, setSaving] = useState(false);

  // Add extra product row state
  const [addBrandFilter, setAddBrandFilter] = useState<string>('all');
  const [addProductId, setAddProductId] = useState<string>('');
  const [addQty, setAddQty] = useState<string>('1');

  const cityOptions = useMemo(() => {
    const list = cities.filter((c) => c.isActive || c.id === submission.cityId);
    if (
      submission.cityId &&
      submission.cityName &&
      !list.some((c) => c.id === submission.cityId)
    ) {
      return [
        {
          id: submission.cityId,
          name: submission.cityName,
          normalizedName: submission.cityName.toLowerCase(),
          isActive: true,
          createdBy: '',
        } satisfies City,
        ...list,
      ];
    }
    return list;
  }, [cities, submission.cityId, submission.cityName]);

  const availableProductsToAdd = useMemo(() => {
    const existingIds = new Set(items.map((i) => i.productId));
    return products
      .filter((p) => {
        if (existingIds.has(p.id)) return false;
        if (addBrandFilter !== 'all' && p.brandId !== addBrandFilter) return false;
        return true;
      })
      .sort((a, b) =>
        getLocalizedProductName(a, language).localeCompare(
          getLocalizedProductName(b, language),
          locale
        )
      );
  }, [products, items, addBrandFilter, language, locale]);

  const effectiveAddProductId =
    addProductId && availableProductsToAdd.some((p) => p.id === addProductId)
      ? addProductId
      : (availableProductsToAdd[0]?.id ?? '');

  const updateItemQty = (productId: string, raw: string) => {
    if (raw === '') {
      setItems((prev) =>
        prev.map((item) => (item.productId === productId ? { ...item, quantity: 0 } : item))
      );
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY) {
      return;
    }
    setItems((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, quantity: parsed } : item))
    );
  };

  const stepItemQty = (productId: string, delta: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item;
        const next = Math.max(0, Math.min(BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY, item.quantity + delta));
        return { ...item, quantity: next };
      })
    );
  };

  const removeItem = (productId: string) => {
    setItems((prev) => prev.filter((item) => item.productId !== productId));
  };

  const handleAddProduct = () => {
    const prod = products.find((p) => p.id === effectiveAddProductId);
    if (!prod) return;
    const qty = Number(addQty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY) {
      showToast({ type: 'error', title: t('editModal.invalidQty') });
      return;
    }
    if (items.length >= BLUEPRINT_LIMITS.MAX_SUBMISSION_ITEMS) {
      showToast({
        type: 'error',
        title: t('editModal.maxItems', { max: BLUEPRINT_LIMITS.MAX_SUBMISSION_ITEMS }),
      });
      return;
    }
    setItems((prev) => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        brandId: prod.brandId,
        brandName: prod.brandName,
        unit: prod.unit,
        quantity: qty,
      },
    ]);
    setAddQty('1');
  };

  const validItems = useMemo(
    () =>
      sortSubmissionItemsByBrand(
        items.filter((item) => item.quantity > 0),
        { brands, productsById, lang: language, locale }
      ),
    [items, brands, productsById, language, locale]
  );
  const groupedItems = useMemo(
    () =>
      groupSubmissionItemsByBrand(items, {
        brands,
        productsById,
        lang: language,
        locale,
      }),
    [items, brands, productsById, language, locale]
  );
  const totalQuantity = validItems.reduce((sum, item) => sum + item.quantity, 0);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    if (validItems.length === 0) {
      showToast({
        type: 'error',
        title: t('editModal.emptyOrderTitle'),
        description: t('editModal.emptyOrderDesc'),
      });
      return;
    }

    if (validItems.length > BLUEPRINT_LIMITS.MAX_SUBMISSION_ITEMS) {
      showToast({
        type: 'error',
        title: t('editModal.maxItems', { max: BLUEPRINT_LIMITS.MAX_SUBMISSION_ITEMS }),
      });
      return;
    }

    const chosenCity = cityOptions.find((c) => c.id === cityId);
    const cleanNote = note.trim().slice(0, BLUEPRINT_LIMITS.NOTES_MAX);

    setSaving(true);
    try {
      const batch = writeBatch(db);
      const subRef = doc(db, 'submissions', submission.id);
      const logRef = doc(collection(db, 'submissions', submission.id, 'audit_logs'));

      const updatePayload: Record<string, unknown> = {
        status,
        items: validItems,
        totalQuantity,
        itemCount: validItems.length,
        note: cleanNote,
        updatedAt: serverTimestamp(),
      };

      if (chosenCity) {
        updatePayload.cityId = chosenCity.id;
        updatePayload.cityName = chosenCity.name;
      }

      batch.update(subRef, updatePayload);
      batch.set(logRef, {
        action: 'updated',
        actorId: user.uid,
        actorName: adminProfile?.fullName || t('role.adminFallback'),
        actorRole: 'admin',
        itemCount: validItems.length,
        totalQuantity,
        summary: t('editModal.auditSummary', {
          count: validItems.length,
          total: totalQuantity,
        }),
        timestamp: serverTimestamp(),
      });

      await batch.commit();
      showToast({
        type: 'success',
        title: t('editModal.updatedToast'),
        description: `${submission.repName} · ${submission.workingDate}`,
      });
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `submissions/${submission.id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50/70">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {t('editModal.title', { repName: submission.repName })}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 font-mono-num">
              {t('editModal.workingDatePrefix')} {submission.workingDate} · @{submission.repUsername}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 cursor-pointer"
            aria-label={t('app.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* City, Status & Note Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {cityOptions.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('app.city')}
                </label>
                <select
                  value={cityId}
                  onChange={(e) => setCityId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  {!cityId && <option value="">{t('editModal.chooseCity')}</option>}
                  {cityOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('app.status')}
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as SubmissionStatus)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="submitted">{getSubmissionStatusLabel('submitted', language)}</option>
                <option value="updated">{getSubmissionStatusLabel('updated', language)}</option>
                <option value="approved">{getSubmissionStatusLabel('approved', language)}</option>
                <option value="locked">{getSubmissionStatusLabel('locked', language)}</option>
              </select>
            </div>

            <div className={cityOptions.length > 0 ? '' : 'sm:col-span-2'}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('app.note')}
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                placeholder={t('editModal.notePlaceholder')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Current Items List */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-bold text-slate-700">
                {t('editModal.itemsCount', {
                  count: validItems.length,
                  total: totalQuantity,
                })}
              </h4>
            </div>

            {items.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                {t('editModal.noItems')}
              </p>
            ) : (
              <div className="space-y-3">
                {groupedItems.map((group) => (
                  <div
                    key={group.brandId}
                    className="rounded-lg border border-slate-200 overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-2 bg-slate-50 border-b border-slate-200 px-4 py-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold text-teal-800 truncate">{group.brandName}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono-num text-[11px] text-slate-500">
                          {t('demand.brandProductCount', { count: group.itemCount })}
                        </span>
                      </div>
                      <span className="font-mono-num font-bold text-slate-800 shrink-0">
                        {t('demand.brandTotalLabel', { total: group.totalQuantity })}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {group.items.map((item) => (
                        <div
                          key={item.productId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {resolveSubmissionItemProductName(item, productsById, language)}
                            </p>
                            <p className="text-xs text-slate-500">
                              <span>{t('editModal.unitLabel', { unit: item.unit })}</span>
                            </p>
                          </div>

                          <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                            <button
                              type="button"
                              onClick={() => stepItemQty(item.productId, -1)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                              aria-label={t('editModal.decreaseAria')}
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              max={BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY}
                              step="any"
                              dir="ltr"
                              value={item.quantity === 0 ? '' : item.quantity}
                              onChange={(e) => updateItemQty(item.productId, e.target.value)}
                              className="h-8 w-20 rounded-md border border-slate-300 px-2 text-center text-sm font-bold font-mono-num"
                            />
                            <button
                              type="button"
                              onClick={() => stepItemQty(item.productId, 1)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                              aria-label={t('editModal.increaseAria')}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeItem(item.productId)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                              title={t('editModal.removeProductAria')}
                              aria-label={t('editModal.removeProductAria')}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Add New Product to Submission */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
            <p className="text-xs font-bold text-slate-700">{t('editModal.addOtherTitle')}</p>
            {availableProductsToAdd.length === 0 ? (
              <p className="text-xs text-slate-500">{t('editModal.allProductsAdded')}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-3">
                  <select
                    value={addBrandFilter}
                    onChange={(e) => setAddBrandFilter(e.target.value)}
                    aria-label={t('editModal.brandFilterAria')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    <option value="all">{t('app.allBrands')}</option>
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-5">
                  <select
                    value={effectiveAddProductId}
                    onChange={(e) => setAddProductId(e.target.value)}
                    aria-label={t('editModal.selectProductAria')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {availableProductsToAdd.map((p) => (
                      <option key={p.id} value={p.id}>
                        {getLocalizedProductName(p, language)} ({p.brandName} · {p.unit})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={BLUEPRINT_LIMITS.MAX_ITEM_QUANTITY}
                    step="any"
                    dir="ltr"
                    value={addQty}
                    onChange={(e) => setAddQty(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-center font-mono-num"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddProduct}
                    className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-teal-700 bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t('app.add')}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {t('app.discard')}
            </button>
            <button
              type="submit"
              disabled={saving || validItems.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>
                {saving ? t('editModal.savingBtn') : t('editModal.saveChangesBtn')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
