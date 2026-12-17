import { useMemo, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Plus, Pencil, Power, Check, X, Search, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { isValidMediaUrl, normalizeMediaUrlInput } from '../../lib/imageUtils';
import {
  getLocalizedProductName,
  matchesProductSearch,
  normalizeCatalogText,
} from '../../lib/utils';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogoThumb, MediaFieldPicker, ProductImageDisplay } from '../CatalogMedia';
import {
  getLocalizedProductTypeLabel,
  getLocalizedProductTypeName,
  getProductTypeSearchCandidates,
  resolveProductTypes,
} from '../../lib/productTypes';
import {
  BLUEPRINT_LIMITS,
  type Brand,
  type GlobalSettings,
  type Product,
} from '../../types/domain';

interface ProductManagerProps {
  brands: Brand[];
  products: Product[];
  settings: GlobalSettings | null;
}

const DEFAULT_UNITS = ['کارتۆن', 'دانە', 'باکێت', 'کیلۆ', 'دەستە', 'شوشە'];

export function ProductManager({ brands, products, settings }: ProductManagerProps) {
  const { user } = useAuth();
  const { t, language, locale } = useLanguage();
  const { showToast } = useToast();
  const productTypes = useMemo(() => resolveProductTypes(settings), [settings]);

  const [brandId, setBrandId] = useState(brands[0]?.id ?? '');
  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameBad, setNameBad] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [productType, setProductType] = useState('');
  const [unit, setUnit] = useState('کارتۆن');
  const [filterBrandId, setFilterBrandId] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBrandId, setEditBrandId] = useState('');
  const [editName, setEditName] = useState('');
  const [editNameAr, setEditNameAr] = useState('');
  const [editNameBad, setEditNameBad] = useState('');
  const [editImageUrl, setEditImageUrl] = useState('');
  const [editProductType, setEditProductType] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const brandById = useMemo(() => new Map(brands.map((b) => [b.id, b])), [brands]);

  const effectiveBrandId =
    brandId && brands.some((b) => b.id === brandId) ? brandId : (brands[0]?.id ?? '');

  const handleAddProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const selectedBrand = brands.find((b) => b.id === effectiveBrandId);
    if (!selectedBrand) {
      showToast({
        type: 'error',
        title: t('products.chooseBrandError'),
        description: t('products.chooseBrandErrorDesc'),
      });
      return;
    }

    const cleanName = name.trim();
    const cleanNameAr = nameAr.trim();
    const cleanNameBad = nameBad.trim();
    const cleanImageUrl = normalizeMediaUrlInput(imageUrl);
    const cleanProductType = productType.trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    const cleanUnit = unit.trim();
    if (!cleanName || cleanName.length > BLUEPRINT_LIMITS.PRODUCT_NAME_MAX) {
      showToast({ type: 'error', title: t('products.invalidName') });
      return;
    }
    if (
      cleanNameAr.length > BLUEPRINT_LIMITS.PRODUCT_NAME_MAX ||
      cleanNameBad.length > BLUEPRINT_LIMITS.PRODUCT_NAME_MAX
    ) {
      showToast({
        type: 'error',
        title: t('products.invalidTranslationLength', {
          max: BLUEPRINT_LIMITS.PRODUCT_NAME_MAX,
        }),
      });
      return;
    }
    if (!isValidMediaUrl(cleanImageUrl)) {
      showToast({
        type: 'error',
        title: t('media.invalidUrlTitle'),
        description: t('media.invalidUrlDesc'),
      });
      return;
    }
    if (!cleanUnit || cleanUnit.length > BLUEPRINT_LIMITS.UNIT_MAX) {
      showToast({ type: 'error', title: t('products.invalidUnit') });
      return;
    }

    const normalizedKey = `${selectedBrand.id}::${normalizeCatalogText(cleanName)}`;
    if (products.some((p) => p.normalizedKey === normalizedKey)) {
      showToast({
        type: 'error',
        title: t('products.duplicateTitle'),
        description: t('products.duplicateDesc', {
          name: cleanName,
          brand: selectedBrand.name,
        }),
      });
      return;
    }

    setSubmitting(true);
    try {
      const qCheck = query(
        collection(db, 'products'),
        where('normalizedKey', '==', normalizedKey)
      );
      const snap = await getDocs(qCheck);
      if (!snap.empty) {
        showToast({
          type: 'error',
          title: t('products.duplicateTitle'),
          description: t('products.duplicateDbDesc', { name: cleanName }),
        });
        setSubmitting(false);
        return;
      }

      const payload: Record<string, unknown> = {
        brandId: selectedBrand.id,
        brandName: selectedBrand.name,
        name: cleanName,
        normalizedKey,
        unit: cleanUnit,
        isActive: true,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanNameAr) payload.name_ar = cleanNameAr;
      if (cleanNameBad) payload.name_bad = cleanNameBad;
      if (cleanImageUrl) payload.imageUrl = cleanImageUrl;
      if (cleanProductType) payload.productType = cleanProductType;

      await addDoc(collection(db, 'products'), payload);

      setName('');
      setNameAr('');
      setNameBad('');
      setImageUrl('');
      setProductType('');
      showToast({
        type: 'success',
        title: t('products.addedTitle'),
        description: `${cleanName} (${selectedBrand.name})`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'products');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (product: Product) => {
    setEditingId(product.id);
    setEditBrandId(product.brandId);
    setEditName(product.name);
    setEditNameAr(product.name_ar ?? '');
    setEditNameBad(product.name_bad ?? '');
    setEditImageUrl(product.imageUrl ?? '');
    setEditProductType(product.productType ?? '');
    setEditUnit(product.unit);
  };

  const saveEdit = async (product: Product) => {
    const selectedBrand = brands.find((b) => b.id === editBrandId);
    if (!selectedBrand) {
      showToast({ type: 'error', title: t('products.invalidSelectedBrand') });
      return;
    }

    const cleanName = editName.trim();
    const cleanNameAr = editNameAr.trim();
    const cleanNameBad = editNameBad.trim();
    const cleanImageUrl = normalizeMediaUrlInput(editImageUrl);
    const cleanProductType = editProductType.trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    const cleanUnit = editUnit.trim();
    if (!cleanName || cleanName.length > BLUEPRINT_LIMITS.PRODUCT_NAME_MAX) {
      showToast({ type: 'error', title: t('products.invalidName') });
      return;
    }
    if (
      cleanNameAr.length > BLUEPRINT_LIMITS.PRODUCT_NAME_MAX ||
      cleanNameBad.length > BLUEPRINT_LIMITS.PRODUCT_NAME_MAX
    ) {
      showToast({
        type: 'error',
        title: t('products.invalidTranslationLength', {
          max: BLUEPRINT_LIMITS.PRODUCT_NAME_MAX,
        }),
      });
      return;
    }
    if (!isValidMediaUrl(cleanImageUrl)) {
      showToast({
        type: 'error',
        title: t('media.invalidUrlTitle'),
        description: t('media.invalidUrlDesc'),
      });
      return;
    }
    if (!cleanUnit || cleanUnit.length > BLUEPRINT_LIMITS.UNIT_MAX) {
      showToast({ type: 'error', title: t('products.invalidEditUnit') });
      return;
    }

    const normalizedKey = `${selectedBrand.id}::${normalizeCatalogText(cleanName)}`;
    if (products.some((p) => p.id !== product.id && p.normalizedKey === normalizedKey)) {
      showToast({
        type: 'error',
        title: t('products.duplicateTitle'),
        description: t('products.duplicateEditDesc', { brand: selectedBrand.name }),
      });
      return;
    }

    setSubmitting(true);
    try {
      await updateDoc(doc(db, 'products', product.id), {
        brandId: selectedBrand.id,
        brandName: selectedBrand.name,
        name: cleanName,
        name_ar: cleanNameAr,
        name_bad: cleanNameBad,
        imageUrl: cleanImageUrl,
        productType: cleanProductType,
        normalizedKey,
        unit: cleanUnit,
        updatedAt: serverTimestamp(),
      });
      setEditingId(null);
      showToast({ type: 'success', title: t('products.updatedTitle') });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${product.id}`);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleActive = async (product: Product) => {
    try {
      await updateDoc(doc(db, 'products', product.id), {
        isActive: !product.isActive,
        updatedAt: serverTimestamp(),
      });
      showToast({
        type: 'success',
        title: product.isActive
          ? t('products.deactivatedTitle')
          : t('products.activatedTitle'),
        description: getLocalizedProductName(product, language),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${product.id}`);
    }
  };

  const handleDeleteProduct = async (product: Product) => {
    setSubmitting(true);
    try {
      await deleteDoc(doc(db, 'products', product.id));
      setConfirmDeleteId(null);
      if (editingId === product.id) setEditingId(null);
      showToast({
        type: 'success',
        title: t('products.deletedTitle'),
        description: getLocalizedProductName(product, language),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${product.id}`);
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = useMemo(() => {
    return products
      .filter((p) => {
        if (filterBrandId !== 'all' && p.brandId !== filterBrandId) return false;
        if (filterType !== 'all' && (p.productType || '') !== filterType) return false;
        return matchesProductSearch(
          p,
          search,
          '',
          '',
          getProductTypeSearchCandidates(p.productType, productTypes)
        );
      })
      .sort((a, b) =>
        getLocalizedProductName(a, language).localeCompare(
          getLocalizedProductName(b, language),
          locale
        )
      );
  }, [products, filterBrandId, filterType, search, language, locale, productTypes]);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-bold text-slate-900 mb-4">{t('products.addTitle')}</h2>
        {brands.length === 0 ? (
          <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
            {t('products.needBrandWarning')}
          </p>
        ) : (
          <form onSubmit={handleAddProduct} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label htmlFor="prod-brand" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('app.brand')}
                </label>
                <select
                  id="prod-brand"
                  value={effectiveBrandId}
                  onChange={(e) => setBrandId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  required
                >
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} {!b.isActive ? `(${t('app.inactive')})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="prod-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('products.nameCkbLabel')} <span className="text-rose-600">*</span>
                </label>
                <input
                  id="prod-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.PRODUCT_NAME_MAX}
                  placeholder={t('products.namePlaceholder')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  required
                />
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="prod-type" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('products.typeLabel')}
                </label>
                <select
                  id="prod-type"
                  value={productType}
                  onChange={(e) => setProductType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">{t('products.typeNoneOption')}</option>
                  {productTypes.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {getLocalizedProductTypeLabel(opt, language)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="prod-unit" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('products.unitLabel')}
                </label>
                <input
                  id="prod-unit"
                  type="text"
                  list="unit-suggestions"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  required
                />
                <datalist id="unit-suggestions">
                  {DEFAULT_UNITS.map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <label htmlFor="prod-name-ar" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('products.nameArLabel')}
                </label>
                <input
                  id="prod-name-ar"
                  type="text"
                  value={nameAr}
                  onChange={(e) => setNameAr(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.PRODUCT_NAME_MAX}
                  placeholder={t('products.nameArPlaceholder')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="prod-name-bad" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('products.nameBadLabel')}
                </label>
                <input
                  id="prod-name-bad"
                  type="text"
                  value={nameBad}
                  onChange={(e) => setNameBad(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.PRODUCT_NAME_MAX}
                  placeholder={t('products.nameBadPlaceholder')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t('products.addBtn')}</span>
                </button>
              </div>
            </div>

            <MediaFieldPicker
              value={imageUrl}
              onChange={setImageUrl}
              preset="product"
              label={t('products.imageLabel')}
              previewName={name || t('app.product')}
            />
          </form>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2 text-sm">
            <h2 className="font-bold text-slate-900">{t('products.catalogTitle')}</h2>
            <span className="text-slate-400">·</span>
            <span className="text-xs text-slate-500 font-mono-num">
              {t('products.countRatio', {
                filtered: filtered.length,
                total: products.length,
              })}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterBrandId}
              onChange={(e) => setFilterBrandId(e.target.value)}
              aria-label={t('products.filterByBrandAria')}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 focus:bg-white focus:border-teal-600 focus:outline-none"
            >
              <option value="all">{t('app.allBrands')}</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              aria-label={t('products.filterByTypeAria')}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 focus:bg-white focus:border-teal-600 focus:outline-none"
            >
              <option value="all">{t('products.allTypesOption')}</option>
              {productTypes.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {getLocalizedProductTypeLabel(opt, language)}
                </option>
              ))}
            </select>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('products.searchPlaceholder')}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 pr-9 pl-3 py-1.5 text-xs text-slate-900 focus:bg-white focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {t('products.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">{t('products.colImage')}</th>
                  <th className="py-3 px-4">{t('app.brand')}</th>
                  <th className="py-3 px-4">{t('products.nameCkbLabel')}</th>
                  <th className="py-3 px-4">{t('products.nameArLabel')}</th>
                  <th className="py-3 px-4">{t('products.nameBadLabel')}</th>
                  <th className="py-3 px-4">{t('products.typeLabel')}</th>
                  <th className="py-3 px-4">{t('products.unitLabel')}</th>
                  <th className="py-3 px-4">{t('app.status')}</th>
                  <th className="py-3 px-4 text-left">{t('app.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((product) => {
                  const isEditing = editingId === product.id;
                  const isConfirmDelete = confirmDeleteId === product.id;
                  const parentBrand = brandById.get(product.brandId);
                  return (
                    <tr key={product.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 align-top">
                        {isEditing ? (
                          <MediaFieldPicker
                            value={editImageUrl}
                            onChange={setEditImageUrl}
                            preset="product"
                            previewName={editName || product.name}
                            compact
                          />
                        ) : (
                          <ProductImageDisplay
                            src={product.imageUrl}
                            alt={getLocalizedProductName(product, language)}
                            variant="thumb"
                          />
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 align-top">
                        {isEditing ? (
                          <select
                            value={editBrandId}
                            onChange={(e) => setEditBrandId(e.target.value)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          >
                            {brands.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="flex items-center gap-2">
                            <BrandLogoThumb
                              src={parentBrand?.logoUrl}
                              name={product.brandName}
                              size="xs"
                            />
                            <span>{product.brandName}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 align-top">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.PRODUCT_NAME_MAX}
                            aria-label={t('products.nameCkbLabel')}
                            className="w-full min-w-[160px] max-w-xs rounded border border-slate-300 px-2.5 py-1 text-sm"
                          />
                        ) : (
                          product.name
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 align-top">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editNameAr}
                            onChange={(e) => setEditNameAr(e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.PRODUCT_NAME_MAX}
                            placeholder={t('products.nameArPlaceholder')}
                            aria-label={t('products.nameArLabel')}
                            className="w-full min-w-[160px] max-w-xs rounded border border-slate-300 px-2.5 py-1 text-sm"
                          />
                        ) : product.name_ar?.trim() ? (
                          product.name_ar
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 align-top">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editNameBad}
                            onChange={(e) => setEditNameBad(e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.PRODUCT_NAME_MAX}
                            placeholder={t('products.nameBadPlaceholder')}
                            aria-label={t('products.nameBadLabel')}
                            className="w-full min-w-[160px] max-w-xs rounded border border-slate-300 px-2.5 py-1 text-sm"
                          />
                        ) : product.name_bad?.trim() ? (
                          product.name_bad
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 align-top">
                        {isEditing ? (
                          <select
                            value={editProductType}
                            onChange={(e) => setEditProductType(e.target.value)}
                            aria-label={t('products.typeLabel')}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            <option value="">{t('products.typeNoneOption')}</option>
                            {productTypes.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                {getLocalizedProductTypeLabel(opt, language)}
                              </option>
                            ))}
                          </select>
                        ) : product.productType?.trim() ? (
                          <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                            {getLocalizedProductTypeName(
                              product.productType,
                              language,
                              productTypes
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 align-top">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editUnit}
                            onChange={(e) => setEditUnit(e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.UNIT_MAX}
                            aria-label={t('products.unitLabel')}
                            className="w-24 rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                        ) : (
                          product.unit
                        )}
                      </td>
                      <td className="py-3 px-4 align-top">
                        <span
                          className={`text-xs font-semibold ${
                            product.isActive ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {product.isActive ? t('app.active') : t('app.inactive')}
                        </span>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => saveEdit(product)}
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
                                {t('app.confirmQuestion')}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleDeleteProduct(product)}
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
                                onClick={() => startEdit(product)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                <span>{t('app.edit')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleActive(product)}
                                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                                  product.isActive
                                    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                }`}
                              >
                                <Power className="h-3.5 w-3.5" />
                                <span>
                                  {product.isActive ? t('app.deactivate') : t('app.activate')}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(product.id)}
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
