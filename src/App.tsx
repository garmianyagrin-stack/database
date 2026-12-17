import { LogOut, ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { ToastProvider } from './context/ToastContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandMark } from './components/BrandMark';
import { LoginScreen } from './components/LoginScreen';
import { AdminWorkspace } from './components/admin/AdminWorkspace';
import { RepWorkspace } from './components/rep/RepWorkspace';
import { OfflineIndicator } from './components/OfflineIndicator';

function AppRouter() {
  const { user, authReady, role, signOutUser } = useAuth();
  const { t } = useLanguage();

  if (!authReady) {
    return (
      <div className="min-h-dvh w-full bg-slate-50 flex flex-col items-center justify-center gap-3 p-6">
        <BrandMark className="h-12 w-12" />
        <p className="text-sm font-semibold text-slate-700">{t('app.name')}</p>
        <p className="text-xs text-slate-500">{t('app.loadingData')}</p>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  if (role === 'admin') {
    return <AdminWorkspace />;
  }

  if (role === 'rep') {
    return <RepWorkspace />;
  }

  return (
    <div className="min-h-dvh w-full bg-slate-50 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-full bg-amber-50 flex items-center justify-center text-amber-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-bold text-slate-900">{t('app.unauthorizedTitle')}</h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          {t('app.unauthorizedDesc', { email: user.email ?? '' })}
        </p>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
          <span>{t('app.signOutSwitchAccount')}</span>
        </button>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <LanguageProvider>
          <ToastProvider>
            <AppRouter />
            <OfflineIndicator />
          </ToastProvider>
        </LanguageProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
