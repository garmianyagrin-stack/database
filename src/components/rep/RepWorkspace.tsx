import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ClipboardList,
  History,
  User,
  LogOut,
  ShieldAlert,
  Bell,
  Clock,
  CheckCheck,
  Settings,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  getLocalizedProductName,
  getRepStatusLabel,
  getTodayDateStr,
  getTomorrowDateStr,
  requestSystemNotificationPermission,
  showSystemNotification,
  syncAppNotificationBadge,
} from '../../lib/utils';
import {
  enableBackgroundPush,
  syncExistingBackgroundPush,
} from '../../lib/backgroundPush';
import type { OrderScheduleBannerTone } from '../../lib/orderSchedule';
import { useOrderScheduleAlerts } from '../../hooks/useOrderScheduleAlerts';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { BrandMark } from '../BrandMark';
import { LanguageSettingsCard } from '../LanguageSettingsCard';
import { LanguageSwitcherButton } from '../LanguageSwitcherButton';
import { NotificationSoundSettingsCard } from '../NotificationSoundSettingsCard';
import { PWAInstallButton } from '../PWAInstallButton';
import { RepDemandForm } from './RepDemandForm';
import { RepHistoryView } from './RepHistoryView';
import { RepProfileView } from './RepProfileView';
import type { Brand, City, GlobalSettings, Product } from '../../types/domain';

type RepTab = 'demand' | 'history' | 'profile' | 'settings';

export function RepWorkspace() {
  const { user, repProfile, authReady, notificationPrefs, signOutUser } = useAuth();
  const { t, language, locale } = useLanguage();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<RepTab>('demand');
  const [workingDate, setWorkingDate] = useState<string>(() => getTomorrowDateStr());
  const defaultDayRef = useRef({ today: getTodayDateStr(), tomorrow: getTomorrowDateStr() });
  const [initialSubmissionId, setInitialSubmissionId] = useState<string | null>(null);

  // Auto-advance default workingDate if mobile PWA stays open across days
  useEffect(() => {
    const syncDateOnRollover = () => {
      const currentToday = getTodayDateStr();
      const currentTomorrow = getTomorrowDateStr();
      if (currentToday !== defaultDayRef.current.today) {
        const prevTomorrow = defaultDayRef.current.tomorrow;
        defaultDayRef.current = { today: currentToday, tomorrow: currentTomorrow };
        setWorkingDate((prev) => (prev === prevTomorrow ? currentTomorrow : prev));
      }
    };

    const timer = setInterval(syncDateOnRollover, 60_000);
    window.addEventListener('focus', syncDateOnRollover);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncDateOnRollover();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', syncDateOnRollover);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [settings, setSettings] = useState<GlobalSettings | null>(null);

  // Schedule Notification state
  const [bellOpen, setBellOpen] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const notificationPrefsRef = useRef(notificationPrefs);
  notificationPrefsRef.current = notificationPrefs;
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const isRepActive = repProfile?.status === 'active';
  const uid = repProfile?.uid;

  const {
    scheduleConfig,
    scheduleEval,
    scheduleAlerts,
    unreadScheduleCount,
    markScheduleAlertRead,
    markAllScheduleAlertsRead,
    getScheduleAlertCopy,
    getScheduleBannerText,
  } = useOrderScheduleAlerts(settings, Boolean(isRepActive));

  const unreadCount = unreadScheduleCount;

  useEffect(() => {
    void syncAppNotificationBadge(unreadCount, t('app.title'));
  }, [unreadCount, t]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const syncPermission = () => setNotifPermission(Notification.permission);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncPermission();
    };
    window.addEventListener('focus', syncPermission);
    window.addEventListener('pageshow', syncPermission);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', syncPermission);
      window.removeEventListener('pageshow', syncPermission);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Automatically keep this rep's device registered for closed-app scheduled push notifications
  useEffect(() => {
    if (!authReady || !user || !isRepActive) return;
    if (notifPermission !== 'granted') return;
    void syncExistingBackgroundPush({
      user,
      language,
      silent: notificationPrefs.soundId === 'silent' || notificationPrefs.volume <= 0,
    });
  }, [
    authReady,
    user,
    isRepActive,
    notifPermission,
    language,
    notificationPrefs.soundId,
    notificationPrefs.volume,
  ]);

  useEffect(() => {
    if (!authReady || !uid || !isRepActive) return;

    const unsubBrands = onSnapshot(
      query(
        collection(db, 'brands'),
        where('isActive', '==', true),
        limit(200)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Brand, 'id'>) }))
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
        setBrands(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'brands')
    );

    const unsubProducts = onSnapshot(
      query(
        collection(db, 'products'),
        where('isActive', '==', true),
        limit(500)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name, localeRef.current));
        setProducts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'products')
    );

    const unsubCities = onSnapshot(
      query(
        collection(db, 'cities'),
        where('isActive', '==', true),
        limit(200)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<City, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name, localeRef.current));
        setCities(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'cities')
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'global'),
      (snap) => {
        setSettings(snap.exists() ? (snap.data() as GlobalSettings) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/global')
    );

    return () => {
      unsubBrands();
      unsubProducts();
      unsubCities();
      unsubSettings();
    };
  }, [authReady, uid, isRepActive]);

  const sortedProducts = useMemo(
    () =>
      [...products].sort((a, b) =>
        getLocalizedProductName(a, language).localeCompare(
          getLocalizedProductName(b, language),
          locale
        )
      ),
    [products, language, locale]
  );

  const sortedCities = useMemo(
    () => [...cities].sort((a, b) => a.name.localeCompare(b.name, locale)),
    [cities, locale]
  );

  const handleEnableBrowserNotifications = async () => {
    const res = await requestSystemNotificationPermission();
    setNotifPermission(res);
    if (res === 'granted') {
      void syncAppNotificationBadge(unreadCount, t('app.title'));
      if (user) {
        void enableBackgroundPush({
          user,
          language,
          silent:
            notificationPrefsRef.current.soundId === 'silent' ||
            notificationPrefsRef.current.volume <= 0,
          requestPermission: false,
        });
      }
      showToast({
        type: 'success',
        title: t('push.enabledToastTitle'),
        description: t('push.enabledToastDesc'),
      });
      void showSystemNotification(
        t('app.name'),
        t('rep.notifEnabledBody'),
        'rep-notif-enabled',
        {
          silent:
            notificationPrefsRef.current.soundId === 'silent' ||
            notificationPrefsRef.current.volume <= 0,
          lang: language,
        }
      );
    } else if (res === 'denied') {
      showToast({
        type: 'info',
        title: t('soundCard.screenBlockedTitle'),
        description: t('soundCard.screenBlockedDesc'),
      });
    }
  };

  if (!repProfile) return null;

  if (!isRepActive) {
    return (
      <div className="min-h-dvh w-full bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-rose-200 bg-white p-6 text-center space-y-4">
          <div className="flex justify-end">
            <LanguageSwitcherButton compact />
          </div>
          <div className="mx-auto w-12 h-12 rounded-full bg-rose-50 flex items-center justify-center text-rose-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            {t('rep.accountSuspendedTitle', {
              status: getRepStatusLabel(repProfile.status, language),
            })}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {t('rep.accountSuspendedDesc')}
          </p>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>{t('app.signOut')}</span>
          </button>
        </div>
      </div>
    );
  }

  const bannerClasses: Record<OrderScheduleBannerTone, string> = {
    slate: 'border-slate-200 bg-slate-100 text-slate-700',
    teal: 'border-teal-200 bg-teal-50 text-teal-900',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    rose: 'border-rose-200 bg-rose-50 text-rose-900',
  };

  return (
    <div className="min-h-dvh w-full bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white safe-top">
        <div className="w-full flex items-center justify-between gap-4 px-4 sm:px-6 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark className="h-8 w-8 shrink-0" badgeCount={unreadCount} />
            <div className="min-w-0">
              <span className="block text-sm font-bold text-slate-900 truncate">
                {settings?.companyName || t('app.name')}
              </span>
              <span className="block text-xs text-slate-500 truncate">
                {repProfile.fullName}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            <PWAInstallButton compact />

            <LanguageSwitcherButton compact />

            <button
              type="button"
              onClick={() => setBellOpen((prev) => !prev)}
              aria-label={t('admin.notificationsAria')}
              className="relative inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 px-1 text-[10px] font-bold font-mono-num text-white flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {bellOpen && (
              <div className="absolute left-0 top-12 z-50 w-80 max-w-[90vw] rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 bg-slate-50">
                  <span className="text-xs font-bold text-slate-900">
                    {t('rep.bellHeader', { count: scheduleAlerts.length })}
                  </span>
                  <div className="flex items-center gap-2.5">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllScheduleAlertsRead}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        <span>{t('rep.markAllAlertsRead')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('settings');
                        setBellOpen(false);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      <span>{t('admin.soundSettingsShort')}</span>
                    </button>
                  </div>
                </div>

                {notifPermission === 'default' && (
                  <div className="border-b border-slate-200 bg-teal-50/60 px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-teal-900">
                      {t('rep.enableMobileAlertsPrompt')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleEnableBrowserNotifications()}
                      className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer shrink-0"
                    >
                      {t('admin.enableBtn')}
                    </button>
                  </div>
                )}

                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {scheduleAlerts.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500">
                      {t('schedule.noAlertsYet')}
                    </p>
                  ) : (
                    scheduleAlerts.map((alert) => {
                      const alertText = getScheduleAlertCopy(
                        alert.milestone,
                        alert.openTime,
                        alert.closeTime
                      );
                      return (
                        <div
                          key={alert.id}
                          onClick={() => markScheduleAlertRead(alert.id)}
                          className={`px-4 py-3 text-xs cursor-pointer transition-colors ${
                            alert.read ? 'bg-white' : 'bg-teal-50/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-bold text-slate-900">{alertText.title}</span>
                            <span className="font-mono-num text-[11px] text-slate-500">
                              {alert.timeLabel}
                            </span>
                          </div>
                          <p className="text-slate-700 leading-relaxed">{alertText.message}</p>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void signOutUser()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{t('app.signOut')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Daily Time Window Notification Strip */}
      <div className="w-full px-4 sm:px-6 pt-3">
        <div
          className={`rounded-lg border px-3.5 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${bannerClasses[scheduleEval.bannerTone]}`}
        >
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 shrink-0" />
            <span>{getScheduleBannerText()}</span>
          </div>
          {notifPermission === 'default' && (
            <button
              type="button"
              onClick={() => void handleEnableBrowserNotifications()}
              className="rounded border border-current px-2.5 py-0.5 text-[11px] font-bold hover:opacity-80 cursor-pointer whitespace-nowrap"
            >
              {t('admin.enableScreenNotifsBtn')}
            </button>
          )}
        </div>
      </div>

      <div className="w-full px-4 sm:px-6 pt-3">
        <nav className="flex items-center gap-1 rounded-xl bg-slate-200/70 p-1 w-full sm:w-fit overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('demand')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'demand'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="h-4 w-4 shrink-0" />
            <span>{t('rep.tab.demand')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'history'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="h-4 w-4 shrink-0" />
            <span>{t('rep.tab.history')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'profile'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <User className="h-4 w-4 shrink-0" />
            <span>{t('rep.tab.profile')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'settings'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Settings className="h-4 w-4 shrink-0" />
            <span>{t('rep.tab.settings')}</span>
          </button>
        </nav>
      </div>

      <main className="w-full flex-1 px-4 sm:px-6 py-5">
        {activeTab === 'demand' && (
          <RepDemandForm
            repProfile={repProfile}
            workingDate={workingDate}
            onChangeWorkingDate={setWorkingDate}
            initialSubmissionId={initialSubmissionId}
            onClearInitialSubmission={() => setInitialSubmissionId(null)}
            brands={brands}
            products={sortedProducts}
            cities={sortedCities}
            settings={settings}
            isScheduleClosed={scheduleConfig.enabled && !scheduleEval.isOpenNow}
            scheduleOpenTime={scheduleConfig.openTime}
            scheduleCloseTime={scheduleConfig.closeTime}
          />
        )}
        {activeTab === 'history' && (
          <RepHistoryView
            repProfile={repProfile}
            brands={brands}
            products={sortedProducts}
            settings={settings}
            onOpenSubmission={(d, subId) => {
              setWorkingDate(d);
              setInitialSubmissionId(subId);
              setActiveTab('demand');
            }}
          />
        )}
        {activeTab === 'profile' && (
          <RepProfileView repProfile={repProfile} cities={sortedCities} brands={brands} />
        )}
        {activeTab === 'settings' && (
          <div className="w-full max-w-4xl space-y-6">
            <LanguageSettingsCard />
            <NotificationSoundSettingsCard />
          </div>
        )}
      </main>
    </div>
  );
}
