import type { AppLanguage } from '../i18n';
import type { Brand, Product, SubmissionItem } from '../types/domain';

export interface SubmissionBrandGroup {
  brandId: string;
  brandName: string;
  items: SubmissionItem[];
  itemCount: number;
  totalQuantity: number;
}

export interface GroupSubmissionItemsOptions {
  brands?: Brand[];
  productsById?: Map<string, Product> | null;
  lang?: AppLanguage;
  locale?: string;
}

function getLangLocale(lang: AppLanguage, locale?: string): string {
  if (locale) return locale;
  if (lang === 'ar') return 'ar';
  if (lang === 'kmr') return 'ku';
  return 'ckb';
}

function getLocalizedItemName(
  item: Pick<SubmissionItem, 'productId' | 'productName'>,
  productsById: Map<string, Product> | null | undefined,
  lang: AppLanguage
): string {
  const catalogProd = productsById?.get(item.productId);
  if (!catalogProd) return item.productName;
  if (lang === 'ar') return catalogProd.name_ar?.trim() || catalogProd.name || item.productName;
  if (lang === 'kmr') return catalogProd.name_bad?.trim() || catalogProd.name || item.productName;
  return catalogProd.name || item.productName;
}

/**
 * Groups an order's line items by brand (ordered by catalog brand sortOrder, then brand name),
 * with products sorted cleanly within each brand group.
 */
export function groupSubmissionItemsByBrand(
  items: SubmissionItem[],
  options?: GroupSubmissionItemsOptions
): SubmissionBrandGroup[] {
  if (!items || items.length === 0) return [];

  const lang = options?.lang ?? 'ckb';
  const locale = getLangLocale(lang, options?.locale);
  const productsById = options?.productsById;

  const brandOrder = new Map<string, number>();
  const brandCatalogName = new Map<string, string>();
  options?.brands?.forEach((b, idx) => {
    brandOrder.set(b.id, b.sortOrder ?? idx);
    if (b.name?.trim()) {
      brandCatalogName.set(b.id, b.name.trim());
    }
  });

  const groupMap = new Map<string, SubmissionBrandGroup>();
  const firstSeenOrder = new Map<string, number>();

  items.forEach((item, index) => {
    if (!item) return;
    const rawBrandId = item.brandId?.trim() || '';
    const fallbackName = item.brandName?.trim() || '—';
    const key = rawBrandId || `name:${fallbackName.toLowerCase()}`;
    const resolvedBrandName =
      (rawBrandId && brandCatalogName.get(rawBrandId)) || fallbackName;

    let group = groupMap.get(key);
    if (!group) {
      group = {
        brandId: rawBrandId || key,
        brandName: resolvedBrandName,
        items: [],
        itemCount: 0,
        totalQuantity: 0,
      };
      groupMap.set(key, group);
      firstSeenOrder.set(key, index);
    }

    group.items.push(item);
    group.itemCount += 1;
    group.totalQuantity += Number(item.quantity) || 0;
  });

  const groups = Array.from(groupMap.entries())
    .sort(([keyA, groupA], [keyB, groupB]) => {
      const orderA = brandOrder.get(groupA.brandId);
      const orderB = brandOrder.get(groupB.brandId);
      if (orderA !== undefined && orderB !== undefined && orderA !== orderB) {
        return orderA - orderB;
      }
      if (orderA !== undefined && orderB === undefined) return -1;
      if (orderA === undefined && orderB !== undefined) return 1;

      const nameCmp = groupA.brandName.localeCompare(groupB.brandName, locale);
      if (nameCmp !== 0) return nameCmp;

      return (firstSeenOrder.get(keyA) ?? 0) - (firstSeenOrder.get(keyB) ?? 0);
    })
    .map(([, group]) => {
      const sortedItems = [...group.items].sort((a, b) =>
        getLocalizedItemName(a, productsById, lang).localeCompare(
          getLocalizedItemName(b, productsById, lang),
          locale
        )
      );
      return {
        ...group,
        items: sortedItems,
      };
    });

  return groups;
}

/**
 * Returns a flat array of submission items cleanly ordered and clustered by brand.
 */
export function sortSubmissionItemsByBrand(
  items: SubmissionItem[],
  options?: GroupSubmissionItemsOptions
): SubmissionItem[] {
  return groupSubmissionItemsByBrand(items, options).flatMap((g) => g.items);
}
