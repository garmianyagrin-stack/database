import {
  BLUEPRINT_LIMITS,
  type AppLanguage,
  type GlobalSettings,
  type ProductTypeDefinition,
} from '../types/domain';

export const DEFAULT_PRODUCT_TYPES: ProductTypeDefinition[] = [
  { key: '٤٠ عەدەدی', name: '٤٠ عەدەدی', name_ar: '', name_bad: '' },
  { key: '٢×٢٥٠', name: '٢×٢٥٠', name_ar: '', name_bad: '' },
  { key: 'عائیلی', name: 'عائیلی', name_ar: '', name_bad: '' },
  { key: '٥٠٠ دیناری', name: '٥٠٠ دیناری', name_ar: '', name_bad: '' },
];

export function sanitizeProductTypeList(
  list: ProductTypeDefinition[] | null | undefined
): ProductTypeDefinition[] {
  if (!Array.isArray(list)) return [];
  const seenKeys = new Set<string>();
  const cleaned: ProductTypeDefinition[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const key = (item.key ?? '').trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    const name = (item.name ?? key).trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    if (!key || !name || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const name_ar = (item.name_ar ?? '').trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    const name_bad = (item.name_bad ?? '').trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);

    cleaned.push({
      key,
      name,
      name_ar,
      name_bad,
    });

    if (cleaned.length >= BLUEPRINT_LIMITS.MAX_PRODUCT_TYPES) break;
  }

  return cleaned;
}

export function resolveProductTypes(
  settingsOrList?: Pick<GlobalSettings, 'productTypes'> | ProductTypeDefinition[] | null
): ProductTypeDefinition[] {
  if (Array.isArray(settingsOrList)) {
    const cleaned = sanitizeProductTypeList(settingsOrList);
    return cleaned.length > 0 ? cleaned : DEFAULT_PRODUCT_TYPES;
  }
  const cleaned = sanitizeProductTypeList(settingsOrList?.productTypes);
  return cleaned.length > 0 ? cleaned : DEFAULT_PRODUCT_TYPES;
}

export function getLocalizedProductTypeLabel(
  entry: ProductTypeDefinition,
  lang: AppLanguage = 'ckb'
): string {
  if (lang === 'ar') {
    return entry.name_ar?.trim() || entry.name || entry.key;
  }
  if (lang === 'kmr') {
    return entry.name_bad?.trim() || entry.name || entry.key;
  }
  return entry.name?.trim() || entry.key;
}

export function getLocalizedProductTypeName(
  typeKey: string | null | undefined,
  lang: AppLanguage = 'ckb',
  settingsOrList?: Pick<GlobalSettings, 'productTypes'> | ProductTypeDefinition[] | null
): string {
  const raw = typeKey?.trim() ?? '';
  if (!raw) return '';
  const list = resolveProductTypes(settingsOrList);
  const match =
    list.find((item) => item.key === raw) ??
    list.find((item) => item.name === raw);
  if (!match) return raw;
  return getLocalizedProductTypeLabel(match, lang);
}

export function getProductTypeSearchCandidates(
  typeKey: string | null | undefined,
  settingsOrList?: Pick<GlobalSettings, 'productTypes'> | ProductTypeDefinition[] | null
): string[] {
  const raw = typeKey?.trim() ?? '';
  if (!raw) return [];
  const list = resolveProductTypes(settingsOrList);
  const match =
    list.find((item) => item.key === raw) ??
    list.find((item) => item.name === raw);
  if (!match) return [raw];
  return [match.key, match.name, match.name_ar ?? '', match.name_bad ?? ''].filter(Boolean);
}
