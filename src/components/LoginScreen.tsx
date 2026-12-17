import { useState, type FormEvent } from 'react';
import { Lock, User, ShieldCheck, ArrowLeft, ExternalLink, AlertCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { FIREBASE_PROJECT_ID } from '../lib/firebase';
import { BLUEPRINT_LIMITS } from '../types/domain';
import { BrandMark } from './BrandMark';
import { LanguageSwitcherButton } from './LanguageSwitcherButton';
import { PWAInstallButton } from './PWAInstallButton';

export function LoginScreen() {
  const { signInAdminWithGoogle, signInAssistantWithUsername, signInRepWithUsername } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [mode, setMode] = useState<'rep' | 'admin'>('rep');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [assistantUsername, setAssistantUsername] = useState('');
  const [assistantPassword, setAssistantPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [authProviderMissing, setAuthProviderMissing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleRepLogin = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setAuthProviderMissing(false);

    const trimmedUser = username.trim();
    if (
      trimmedUser.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
      !BLUEPRINT_LIMITS.USERNAME_REGEX.test(trimmedUser)
    ) {
      setFormError(t('login.invalidRepUser'));
      return;
    }
    if (password.length < 6) {
      setFormError(t('login.passwordTooShort'));
      return;
    }

    setLoading(true);
    try {
      await signInRepWithUsername(trimmedUser, password);
      showToast({
        type: 'success',
        title: t('login.welcomeBack'),
        description: t('login.repSuccessDesc'),
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setAuthProviderMissing(true);
        setFormError(t('login.providerDisabled'));
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password'
      ) {
        setFormError(t('login.wrongRepCreds'));
      } else if (code === 'auth/too-many-requests') {
        setFormError(t('login.tooManyRequests'));
      } else {
        setFormError(t('login.repFailed'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAssistantLogin = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setAuthProviderMissing(false);

    const trimmedUser = assistantUsername.trim();
    if (
      trimmedUser.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
      !BLUEPRINT_LIMITS.USERNAME_REGEX.test(trimmedUser)
    ) {
      setFormError(t('login.invalidAsstUser'));
      return;
    }
    if (assistantPassword.length < 6) {
      setFormError(t('login.passwordTooShort'));
      return;
    }

    setLoading(true);
    try {
      await signInAssistantWithUsername(trimmedUser, assistantPassword);
      showToast({
        type: 'success',
        title: t('login.welcomeBack'),
        description: t('login.asstSuccessDesc'),
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setAuthProviderMissing(true);
        setFormError(t('login.asstProviderDisabled'));
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password'
      ) {
        setFormError(t('login.wrongAsstCreds'));
      } else {
        setFormError(t('login.asstFailed'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAdminGoogleLogin = async () => {
    setFormError(null);
    setLoading(true);
    try {
      await signInAdminWithGoogle();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code !== 'auth/popup-closed-by-user') {
        setFormError(t('login.googleFailed'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-slate-50 flex flex-col justify-between">
      <header className="border-b border-slate-200 bg-white px-4 sm:px-6 py-4">
        <div className="w-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark className="h-9 w-9 shrink-0" />
            <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
              {t('app.name')}
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {t('app.subtitle')}
            </span>
            <LanguageSwitcherButton compact />
            <PWAInstallButton compact />
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="mb-6">
            <h1 className="text-2xl font-bold text-slate-900">{t('login.title')}</h1>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{t('login.subtitle')}</p>
          </div>

          <div className="mb-6 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('rep');
                setFormError(null);
              }}
              className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'rep'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('login.tabRep')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('admin');
                setFormError(null);
              }}
              className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'admin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('login.tabAdmin')}
            </button>
          </div>

          {formError && (
            <div className="mb-5 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 leading-relaxed">
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{formError}</span>
              </div>
              {authProviderMissing && (
                <div className="mt-2.5 pt-2.5 border-t border-rose-200 text-rose-900 space-y-1.5">
                  <p className="font-semibold">{t('login.howToEnableTitle')}</p>
                  <p>{t('login.howToEnableDesc')}</p>
                  <a
                    href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-semibold text-rose-700 underline"
                  >
                    <span>{t('login.openFirebaseAuth')}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}
            </div>
          )}

          {mode === 'rep' ? (
            <form onSubmit={handleRepLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="rep-username"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {t('login.usernameLabel')}
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    id="rep-username"
                    type="text"
                    dir="ltr"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ahmad.karim"
                    className="w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                    required
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="rep-password"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {t('login.passwordLabel')}
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    id="rep-password"
                    type="password"
                    dir="ltr"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <span>{loading ? t('app.pleaseWait') : t('login.repSubmit')}</span>
                <ArrowLeft className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              <div className="space-y-3">
                <p className="text-xs font-semibold text-slate-700">
                  {t('login.primaryAdminHeading')}
                </p>
                <button
                  type="button"
                  onClick={handleAdminGoogleLogin}
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2.5 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>{loading ? t('app.pleaseWait') : t('login.googleBtn')}</span>
                </button>
              </div>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200" />
                <span className="mx-3 shrink text-xs text-slate-400">
                  {t('login.orAssistant')}
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <form onSubmit={handleAssistantLogin} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="asst-username"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    {t('login.asstUsernameLabel')}
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      id="asst-username"
                      type="text"
                      dir="ltr"
                      autoComplete="username"
                      value={assistantUsername}
                      onChange={(e) => setAssistantUsername(e.target.value)}
                      placeholder="assistant1"
                      className="w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="asst-password"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    {t('login.asstPasswordLabel')}
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      id="asst-password"
                      type="password"
                      dir="ltr"
                      autoComplete="current-password"
                      value={assistantPassword}
                      onChange={(e) => setAssistantPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                      required
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <span>{loading ? t('app.pleaseWait') : t('login.asstSubmit')}</span>
                  <ArrowLeft className="h-4 w-4" />
                </button>
              </form>
            </div>
          )}
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white px-6 py-3.5 text-center text-xs text-slate-500">
        {t('login.footer')}
      </footer>
    </div>
  );
}
