import type { AppLanguage } from '../types/domain';

export type { AppLanguage };

export type TranslationParams = Record<string, string | number>;

export interface LanguageOption {
  code: AppLanguage;
  nativeName: string;
  shortLabel: string;
  dir: 'rtl';
  htmlLang: string;
  locale: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  {
    code: 'ckb',
    nativeName: 'کوردی سۆرانی',
    shortLabel: 'سۆرانی',
    dir: 'rtl',
    htmlLang: 'ckb',
    locale: 'ckb',
  },
  {
    code: 'kmr',
    nativeName: 'کوردی بادینی',
    shortLabel: 'بادینی',
    dir: 'rtl',
    htmlLang: 'kmr',
    locale: 'ku',
  },
  {
    code: 'ar',
    nativeName: 'العربية',
    shortLabel: 'العربية',
    dir: 'rtl',
    htmlLang: 'ar',
    locale: 'ar',
  },
];

export const DEFAULT_LANGUAGE: AppLanguage = 'ckb';

export function isValidAppLanguage(val: unknown): val is AppLanguage {
  return val === 'ckb' || val === 'kmr' || val === 'ar';
}
