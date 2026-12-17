import { ar } from './ar';
import { ckb, type TranslationDictionary, type TranslationKey } from './ckb';
import { kmr } from './kmr';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_OPTIONS,
  isValidAppLanguage,
  type AppLanguage,
  type LanguageOption,
  type TranslationParams,
} from './types';

export { DEFAULT_LANGUAGE, LANGUAGE_OPTIONS, isValidAppLanguage };
export type { AppLanguage, LanguageOption, TranslationKey, TranslationParams };

const DICTIONARIES: Record<AppLanguage, TranslationDictionary> = {
  ckb,
  kmr,
  ar,
};

export function getLanguageOption(lang: AppLanguage): LanguageOption {
  return LANGUAGE_OPTIONS.find((opt) => opt.code === lang) ?? LANGUAGE_OPTIONS[0];
}

export function translate(
  lang: AppLanguage,
  key: TranslationKey,
  params?: TranslationParams
): string {
  const dict = DICTIONARIES[lang] ?? ckb;
  let template = dict[key] ?? ckb[key] ?? key;

  if (params) {
    for (const [paramKey, paramValue] of Object.entries(params)) {
      template = template.split(`{${paramKey}}`).join(String(paramValue));
    }
  }
  return template;
}
