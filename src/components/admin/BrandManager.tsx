import { useState, type FormEvent } from 'react';
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { Plus, Pencil, Power, Check, X, Search, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { isValidMediaUrl, normalizeMediaUrlInput } from '../../lib/imageUtils';
import { normalizeCatalogText } from '../../lib/utils';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogoThumb, MediaFieldPicker } from '../CatalogMedia';
import { BLUEPRINT_LIMITS, type Brand, type Product } from '../../types/domain';

interface BrandManagerProps {
  brands: Brand[];
  products: Product[];
}

export function BrandManager({ brands, products }: BrandManagerProps) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [name, setName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [sortOrder, setSortOrder] = useState('1');
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLogoUrl, setEditLogoUrl] = useState('');
  const [editSortOrder, setEditSortOrder] = useState('1');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const productCounts = new Map<string, number>();
  for (const p of products) {
    productCounts.set(p.brandId, (productCounts.get(p.brandId) ?? 0) + 1);
  }

  const handleAddBrand = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const cleanName = name.trim();
    const cleanLogoUrl = normalizeMediaUrlInput(logoUrl);
    if (!cleanName || cleanName.length > BLUEPRINT_LIMITS.BRAND_NAME_MAX) {
      showToast({
        type: 'error',
        title: t('brands.invalidName'),
        description: t('brands.invalidNameDesc', { max: BLUEPRINT_LIMITS.BRAND_NAME_MAX }),
      });
      return;
    }
    if (!isValidMediaUrl(cleanLogoUrl)) {
      showToast({
        type: 'error',
        title: t('media.invalidUrlTitle'),
        description: t('media.invalidUrlDesc'),
      });
      return;
    }

    const normalized = normalizeCatalogText(cleanName);
    const dup = brands.find((b) => b.normalizedName === normalized);
    if (dup) {
      showToast({
        type: 'error',
        title: t('brands.duplicateTitle'),
        description: t('brands.duplicateDesc', { name: cleanName }),
      });
      return;
    }

    const parsedOrder = Number(sortOrder);
    const safeOrder = Number.isFinite(parsedOrder) && parsedOrder >= 0 ? Math.min(parsedOrder, 100000) : brands.length + 1;

    setSubmitting(true);
    try {
      const qCheck = query(
        collection(db, 'brands'),
        where('normalizedName', '==', normalized)
      );
      const existingSnap = await getDocs(qCheck);
      if (!existingSnap.empty) {
        showToast({
          type: 'error',
          title: t('brands.duplicateTitle'),
          description: t('brands.duplicateDbDesc', { name: cleanName }),
        });
        setSubmitting(false);
        return;
      }

      const brandRef = doc(collection(db, 'brands'));
      const batch = writeBatch(db);
      const brandPayload: Record<string, unknown> = {
        name: cleanName,
        normalizedName: normalized,
        isActive: true,
        sortOrder: safeOrder,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanLogoUrl) {
        brandPayload.logoUrl = cleanLogoUrl;
      }
      batch.set(brandRef, brandPayload);
      await batch.commit();

      setName('');
      setLogoUrl('');
      setSortOrder(String(brands.length + 2));
      showToast({
        type: 'success',
        title: t('brands.addedTitle'),
        description: t('brands.addedDesc', { name: cleanName }),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'brands');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (brand: Brand) => {
    setEditingId(brand.id);
    setEditName(brand.name);
    setEditLogoUrl(brand.logoUrl ?? '');
    setEditSortOrder(String(brand.sortOrder ?? 1));
  };

  const saveEdit = async (brand: Brand) => {
    const cleanName = editName.trim();
    const cleanLogoUrl = normalizeMediaUrlInput(editLogoUrl);
    if (!cleanName || cleanName.length > BLUEPRINT_LIMITS.BRAND_NAME_MAX) {
      showToast({ type: 'error', title: t('brands.invalidName') });
      return;
    }
    if (!isValidMediaUrl(cleanLogoUrl)) {
      showToast({
        type: 'error',
        title: t('media.invalidUrlTitle'),
        description: t('media.invalidUrlDesc'),
      });
      return;
    }

    const normalized = normalizeCatalogText(cleanName);
    const dup = brands.find((b) => b.id !== brand.id && b.normalizedName === normalized);
    if (dup) {
      showToast({
        type: 'error',
        title: t('brands.duplicateTitle'),
        description: t('brands.duplicateEditDesc', { name: cleanName }),
      });
      return;
    }

    const parsedOrder = Number(editSortOrder);
    const safeOrder = Number.isFinite(parsedOrder) && parsedOrder >= 0 ? Math.min(parsedOrder, 100000) : brand.sortOrder;

    setSubmitting(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'brands', brand.id), {
        name: cleanName,
        normalizedName: normalized,
        logoUrl: cleanLogoUrl,
        sortOrder: safeOrder,
        updatedAt: serverTimestamp(),
      });

      // Keep denormalized brandName synchronized on products under this brand
      if (cleanName !== brand.name) {
        const affectedProducts = products.filter((p) => p.brandId === brand.id);
        for (const prod of affectedProducts) {
          batch.update(doc(db, 'products', prod.id), {
            brandName: cleanName,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      setEditingId(null);
      showToast({ type: 'success', title: t('brands.updatedTitle') });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `brands/${brand.id}`);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleActive = async (brand: Brand) => {
    try {
      await updateDoc(doc(db, 'brands', brand.id), {
        isActive: !brand.isActive,
        updatedAt: serverTimestamp(),
      });
      showToast({
        type: 'success',
        title: brand.isActive ? t('brands.deactivatedTitle') : t('brands.activatedTitle'),
        description: brand.name,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `brands/${brand.id}`);
    }
  };

  const handleDeleteBrand = async (brand: Brand) => {
    setSubmitting(true);
    try {
      const batch = writeBatch(db);
      const childProducts = products.filter((p) => p.brandId === brand.id);
      for (const prod of childProducts) {
        batch.delete(doc(db, 'products', prod.id));
      }
      batch.delete(doc(db, 'brands', brand.id));
      await batch.commit();

      setConfirmDeleteId(null);
      if (editingId === brand.id) setEditingId(null);
      showToast({
        type: 'success',
        title: t('brands.deletedTitle'),
        description:
          childProducts.length > 0
            ? t('brands.deletedWithProductsDesc', {
                name: brand.name,
                count: childProducts.length,
              })
            : brand.name,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `brands/${brand.id}`);
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = brands.filter((b) =>
    search.trim() ? b.name.toLowerCase().includes(search.trim().toLowerCase()) : true
  );

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-bold text-slate-900 mb-4">{t('brands.addTitle')}</h2>
        <form onSubmit={handleAddBrand} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-7">
              <label htmlFor="brand-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t('brands.nameLabel')}
              </label>
              <input
                id="brand-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={BLUEPRINT_LIMITS.BRAND_NAME_MAX}
                placeholder={t('brands.namePlaceholder')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="brand-order" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t('brands.sortOrderLabel')}
              </label>
              <input
                id="brand-order"
                type="number"
                min={0}
                max={100000}
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>{t('brands.addBtn')}</span>
              </button>
            </div>
          </div>

          <MediaFieldPicker
            value={logoUrl}
            onChange={setLogoUrl}
            preset="brand"
            label={t('brands.logoLabel')}
            previewName={name || 'B'}
          />
        </form>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2 text-sm">
            <h2 className="font-bold text-slate-900">{t('brands.registryTitle')}</h2>
            <span className="text-slate-400">·</span>
            <span className="text-xs text-slate-500 font-mono-num">
              {t('brands.countSuffix', { count: brands.length })}
            </span>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('brands.searchPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 pr-9 pl-3 py-1.5 text-xs text-slate-900 focus:bg-white focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {t('brands.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">{t('brands.sortOrderLabel')}</th>
                  <th className="py-3 px-4">{t('brands.colLogo')}</th>
                  <th className="py-3 px-4">{t('brands.nameLabel')}</th>
                  <th className="py-3 px-4">{t('brands.colProducts')}</th>
                  <th className="py-3 px-4">{t('app.status')}</th>
                  <th className="py-3 px-4 text-left">{t('app.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((brand) => {
                  const isEditing = editingId === brand.id;
                  const isConfirmDelete = confirmDeleteId === brand.id;
                  const count = productCounts.get(brand.id) ?? 0;

                  return (
                    <tr key={brand.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono-num text-slate-600 align-top">
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            value={editSortOrder}
                            onChange={(e) => setEditSortOrder(e.target.value)}
                            className="w-20 rounded border border-slate-300 px-2 py-1 text-xs font-mono-num"
                          />
                        ) : (
                          brand.sortOrder
                        )}
                      </td>
                      <td className="py-3 px-4 align-top">
                        {isEditing ? (
                          <MediaFieldPicker
                            value={editLogoUrl}
                            onChange={setEditLogoUrl}
                            preset="brand"
                            previewName={editName || brand.name}
                            compact
                          />
                        ) : (
                          <BrandLogoThumb src={brand.logoUrl} name={brand.name} size="sm" />
                        )}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 align-top">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.BRAND_NAME_MAX}
                            className="w-full max-w-xs rounded border border-slate-300 px-2.5 py-1 text-sm"
                          />
                        ) : (
                          brand.name
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 font-mono-num">
                        {t('brands.productsCountCell', { count })}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-xs font-semibold ${
                            brand.isActive ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {brand.isActive ? t('app.active') : t('app.inactive')}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => saveEdit(brand)}
                                disabled={submitting}
                                className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer whitespace-nowrap"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>{t('app.save')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>{t('app.cancel')}</span>
                              </button>
                            </>
                          ) : isConfirmDelete ? (
                            <>
                              <span className="text-xs font-semibold text-rose-700 ml-1">
                                {count > 0
                                  ? t('brands.confirmWithProducts', { count })
                                  : t('app.confirmQuestion')}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleDeleteBrand(brand)}
                                disabled={submitting}
                                className="rounded-md bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer whitespace-nowrap"
                              >
                                {t('app.yesDelete')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                              >
                                {t('app.no')}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEdit(brand)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                <span>{t('app.edit')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleActive(brand)}
                                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                                  brand.isActive
                                    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                }`}
                              >
                                <Power className="h-3.5 w-3.5" />
                                <span>{brand.isActive ? t('app.deactivate') : t('app.activate')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(brand.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>{t('app.delete')}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
