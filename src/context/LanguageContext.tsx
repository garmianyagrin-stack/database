import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_OPTIONS,
  getLanguageOption,
  isValidAppLanguage,
  translate,
  type AppLanguage,
  type LanguageOption,
  type TranslationKey,
  type TranslationParams,
} from '../i18n';
import {
  GUEST_LANG_STORAGE_KEY,
  getUserLanguageStorageKey,
  useAuth,
} from './AuthContext';

export type TranslateFn = (key: TranslationKey, params?: TranslationParams) => string;

interface LanguageContextValue {
  language: AppLanguage;
  languageOption: LanguageOption;
  locale: string;
  cloudSynced: boolean;
  savingLanguage: boolean;
  setLanguage: (lang: AppLanguage) => Promise<{ cloudSynced: boolean }>;
  t: TranslateFn;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readStoredLanguage(key: string): AppLanguage | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(key);
    return isValidAppLanguage(val) ? val : null;
  } catch {
    return null;
  }
}

export function getActiveFallbackLanguage(): AppLanguage {
  if (typeof document !== 'undefined') {
    const htmlLang = document.documentElement.lang;
    if (isValidAppLanguage(htmlLang)) return htmlLang;
  }
  return readStoredLanguage(GUEST_LANG_STORAGE_KEY) ?? DEFAULT_LANGUAGE;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { user, userLanguage, saveLanguagePref } = useAuth();
  const [guestLanguage, setGuestLanguage] = useState<AppLanguage>(
    () => readStoredLanguage(GUEST_LANG_STORAGE_KEY) ?? DEFAULT_LANGUAGE
  );
  const [cloudSynced, setCloudSynced] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);

  const uid = user?.uid ?? null;

  const language: AppLanguage = useMemo(() => {
    if (uid) {
      return userLanguage ?? readStoredLanguage(getUserLanguageStorageKey(uid)) ?? DEFAULT_LANGUAGE;
    }
    return guestLanguage;
  }, [uid, userLanguage, guestLanguage]);

  const languageOption = useMemo(() => getLanguageOption(language), [language]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dir = languageOption.dir;
    document.documentElement.lang = languageOption.htmlLang;

    const localizedTitle = translate(language, 'app.title');
    const badgeMatch = document.title.match(/^(\(\d+\+?\)\s+)/);
    document.title = badgeMatch ? `${badgeMatch[1]}${localizedTitle}` : localizedTitle;
  }, [language, languageOption]);

  const setLanguage = useCallback(
    async (nextLang: AppLanguage): Promise<{ cloudSynced: boolean }> => {
      setSavingLanguage(true);
      try {
        if (!uid) {
          setGuestLanguage(nextLang);
        }
        const result = await saveLanguagePref(nextLang);
        setCloudSynced(result.cloudSynced);
        return result;
      } finally {
        setSavingLanguage(false);
      }
    },
    [uid, saveLanguagePref]
  );

  const t = useCallback<TranslateFn>(
    (key, params) => translate(language, key, params),
    [language]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      languageOption,
      locale: languageOption.locale,
      cloudSynced,
      savingLanguage,
      setLanguage,
      t,
    }),
    [language, languageOption, cloudSynced, savingLanguage, setLanguage, t]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}

export { LANGUAGE_OPTIONS };
