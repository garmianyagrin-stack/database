import { useEffect, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Activity,
  LayoutDashboard,
  Layers,
  Package,
  Users,
  ClipboardList,
  FileBarChart2,
  Settings,
  ShieldCheck,
  LogOut,
  Menu,
  X,
  Bell,
  CheckCheck,
  Clock,
  Trash2,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  formatDateTimeDisplay,
  getRepStatusLabel,
  getTodayDateStr,
  getTomorrowDateStr,
  playNotificationSound,
  requestSystemNotificationPermission,
  showSystemNotification,
  syncAppNotificationBadge,
} from '../../lib/utils';
import {
  enableBackgroundPush,
  syncExistingBackgroundPush,
  syncServerOrderSchedule,
} from '../../lib/backgroundPush';
import { resolveOrderScheduleConfig } from '../../lib/orderSchedule';
import { useOrderScheduleAlerts } from '../../hooks/useOrderScheduleAlerts';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import type { TranslationKey } from '../../i18n';
import { BrandMark } from '../BrandMark';
import { LanguageSwitcherButton } from '../LanguageSwitcherButton';
import { PWAInstallButton } from '../PWAInstallButton';
import { DailyDemandDashboard } from './DailyDemandDashboard';
import { RepOrdersByDateView } from './RepOrdersByDateView';
import { MonitoringView } from './MonitoringView';
import { BrandManager } from './BrandManager';
import { ProductManager } from './ProductManager';
import { RepManager } from './RepManager';
import { AdminAssistantsManager } from './AdminAssistantsManager';
import { ReportsView } from './ReportsView';
import { SettingsView } from './SettingsView';
import type {
  AdminProfile,
  AppNotification,
  Brand,
  City,
  DailyPeriod,
  GlobalSettings,
  Product,
  Representative,
  Submission,
} from '../../types/domain';

type AdminTab =
  | 'demand'
  | 'repOrders'
  | 'monitoring'
  | 'brands'
  | 'products'
  | 'reps'
  | 'assistants'
  | 'reports'
  | 'settings';

const NAV_ITEMS: { id: AdminTab; labelKey: TranslationKey; icon: typeof LayoutDashboard }[] = [
  { id: 'demand', labelKey: 'admin.nav.demand', icon: LayoutDashboard },
  { id: 'repOrders', labelKey: 'admin.nav.repOrders', icon: ClipboardList },
  { id: 'monitoring', labelKey: 'admin.nav.monitoring', icon: Activity },
  { id: 'brands', labelKey: 'admin.nav.brands', icon: Layers },
  { id: 'products', labelKey: 'admin.nav.products', icon: Package },
  { id: 'reps', labelKey: 'admin.nav.reps', icon: Users },
  { id: 'assistants', labelKey: 'admin.nav.assistants', icon: ShieldCheck },
  { id: 'reports', labelKey: 'admin.nav.reports', icon: FileBarChart2 },
  { id: 'settings', labelKey: 'admin.nav.settings', icon: Settings },
];

export function AdminWorkspace() {
  const { user, authReady, adminProfile, isSuperAdmin, notificationPrefs, signOutUser } = useAuth();
  const { language, locale, t } = useLanguage();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<AdminTab>('demand');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [workingDate, setWorkingDate] = useState<string>(() => getTomorrowDateStr());
  const defaultDayRef = useRef({ today: getTodayDateStr(), tomorrow: getTomorrowDateStr() });
  const tRef = useRef(t);
  tRef.current = t;
  const langRef = useRef(language);
  langRef.current = language;
  const localeRef = useRef(locale);
  localeRef.current = locale;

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

  const [admins, setAdmins] = useState<AdminProfile[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [representatives, setRepresentatives] = useState<Representative[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(true);
  const [dailyPeriod, setDailyPeriod] = useState<DailyPeriod | null>(null);
  const [settings, setSettings] = useState<GlobalSettings | null>(null);

  // Notifications state
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [bellOpen, setBellOpen] = useState(false);
  const [confirmDeleteAllNotifs, setConfirmDeleteAllNotifs] = useState(false);
  const [deletingNotifs, setDeletingNotifs] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(false);
  const initialNotifsLoadedRef = useRef(false);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const notificationPrefsRef = useRef(notificationPrefs);
  notificationPrefsRef.current = notificationPrefs;

  const uid = user?.uid;
  const isAdminActive = !adminProfile || adminProfile.status === 'active';

  const {
    scheduleAlerts,
    unreadScheduleCount,
    markScheduleAlertRead,
    markAllScheduleAlertsRead,
    getScheduleAlertCopy,
  } = useOrderScheduleAlerts(settings, Boolean(authReady && uid && isAdminActive));

  const unreadCount = uid
    ? notifications.filter((n) => !(n.readBy ?? []).includes(uid)).length
    : 0;
  const totalUnreadCount = unreadCount + unreadScheduleCount;

  useEffect(() => {
    void syncAppNotificationBadge(totalUnreadCount, t('app.title'));
  }, [totalUnreadCount, t]);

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

  // Automatically keep this device subscribed to true closed-app background push when permitted
  useEffect(() => {
    if (!authReady || !user || !isAdminActive) return;
    if (notifPermission !== 'granted') return;
    void syncExistingBackgroundPush({
      user,
      language,
      silent: notificationPrefs.soundId === 'silent' || notificationPrefs.volume <= 0,
    });
  }, [
    authReady,
    user,
    isAdminActive,
    notifPermission,
    language,
    notificationPrefs.soundId,
    notificationPrefs.volume,
  ]);

  // Keep the backend background scheduler synchronized with the active Firestore order schedule
  useEffect(() => {
    if (!authReady || !user || !isAdminActive || !settings) return;
    const cfg = resolveOrderScheduleConfig(settings);
    void syncServerOrderSchedule({
      user,
      enabled: cfg.enabled,
      openTime: cfg.openTime,
      closeTime: cfg.closeTime,
    });
  }, [
    authReady,
    user,
    isAdminActive,
    settings?.orderScheduleEnabled,
    settings?.orderOpenTime,
    settings?.orderCloseTime,
  ]);

  const formatNotifMessage = (notif: AppNotification): string => {
    if (notif.repName) {
      return tRef.current(
        notif.type === 'updated_submission' ? 'notif.repUpdatedOrder' : 'notif.repNewOrder',
        {
          repName: notif.repName,
          cityName: notif.cityName || '—',
        }
      );
    }
    return notif.message;
  };

  useEffect(() => {
    if (!authReady || !uid || !isAdminActive) return;

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(20)),
      (snap) => {
        setAdmins(snap.docs.map((d) => d.data() as AdminProfile));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins')
    );

    const unsubCities = onSnapshot(
      query(collection(db, 'cities'), orderBy('name', 'asc'), limit(200)),
      (snap) => {
        setCities(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<City, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'cities')
    );

    const unsubBrands = onSnapshot(
      query(collection(db, 'brands'), orderBy('sortOrder', 'asc'), limit(200)),
      (snap) => {
        setBrands(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Brand, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'brands')
    );

    const unsubProducts = onSnapshot(
      query(collection(db, 'products'), orderBy('name', 'asc'), limit(500)),
      (snap) => {
        setProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'products')
    );

    const unsubReps = onSnapshot(
      query(collection(db, 'representatives'), orderBy('fullName', 'asc'), limit(200)),
      (snap) => {
        setRepresentatives(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Representative, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'representatives')
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'global'),
      (snap) => {
        setSettings(snap.exists() ? (snap.data() as GlobalSettings) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/global')
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AppNotification, 'id'>),
        }));
        setNotifications(list);

        if (!initialNotifsLoadedRef.current) {
          list.forEach((n) => seenNotifIdsRef.current.add(n.id));
          initialNotifsLoadedRef.current = true;
          const initialUnread = list.filter((n) => !(n.readBy ?? []).includes(uid));
          if (initialUnread.length > 0) {
            const summaryTag = `admin-unread-${initialUnread.length}`;
            let alreadyNotified = false;
            try {
              alreadyNotified = sessionStorage.getItem(`shahriyar_notif_${summaryTag}`) === '1';
              if (!alreadyNotified) {
                sessionStorage.setItem(`shahriyar_notif_${summaryTag}`, '1');
              }
            } catch {
              alreadyNotified = false;
            }
            if (!alreadyNotified) {
              const isSilent =
                notificationPrefsRef.current.soundId === 'silent' ||
                notificationPrefsRef.current.volume <= 0;
              void showSystemNotification(
                tRef.current('app.name'),
                tRef.current('admin.unreadSummaryNotif', { count: initialUnread.length }),
                'shahriyar-unread-summary',
                { silent: isSilent, lang: langRef.current }
              );
            }
          }
          return;
        }

        const freshOnes = list.filter(
          (n) => !seenNotifIdsRef.current.has(n.id) && !(n.readBy ?? []).includes(uid)
        );
        list.forEach((n) => seenNotifIdsRef.current.add(n.id));

        if (freshOnes.length > 0) {
          const isSilent =
            notificationPrefsRef.current.soundId === 'silent' ||
            notificationPrefsRef.current.volume <= 0;
          playNotificationSound(
            notificationPrefsRef.current.soundId,
            notificationPrefsRef.current.volume
          );
          for (const item of freshOnes.slice(0, 3)) {
            const localizedMsg = formatNotifMessage(item);
            showToast({
              type: 'info',
              title:
                item.type === 'updated_submission'
                  ? tRef.current('admin.updatedOrderToastTitle')
                  : tRef.current('admin.newOrderToastTitle'),
              description: localizedMsg,
            });
            void showSystemNotification(
              tRef.current('admin.systemOrderNotifTitle'),
              localizedMsg,
              item.id,
              { silent: isSilent, lang: langRef.current }
            );
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    return () => {
      unsubAdmins();
      unsubCities();
      unsubBrands();
      unsubProducts();
      unsubReps();
      unsubSettings();
      unsubNotifs();
    };
  }, [authReady, uid, isAdminActive, showToast]);

  useEffect(() => {
    if (!authReady || !uid || !workingDate || !isAdminActive) return;

    setSubmissionsLoading(true);
    const unsubSubmissions = onSnapshot(
      query(
        collection(db, 'submissions'),
        where('workingDate', '==', workingDate),
        limit(200)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
          .sort((a, b) => a.repName.localeCompare(b.repName, localeRef.current));
        setSubmissions(list);
        setSubmissionsLoading(false);
      },
      (err) => {
        setSubmissionsLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'submissions');
      }
    );

    const unsubPeriod = onSnapshot(
      doc(db, 'daily_periods', workingDate),
      (snap) => {
        setDailyPeriod(snap.exists() ? (snap.data() as DailyPeriod) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `daily_periods/${workingDate}`)
    );

    return () => {
      unsubSubmissions();
      unsubPeriod();
    };
  }, [authReady, uid, workingDate, isAdminActive]);

  const handleMarkNotifRead = async (notif: AppNotification) => {
    if (!uid) return;
    setWorkingDate(notif.workingDate);
    setActiveTab('demand');
    setBellOpen(false);
    if ((notif.readBy ?? []).includes(uid)) return;
    try {
      await updateDoc(doc(db, 'notifications', notif.id), {
        readBy: arrayUnion(uid),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${notif.id}`);
    }
  };

  const handleMarkAllNotifsRead = async () => {
    markAllScheduleAlertsRead();
    if (!uid) return;
    const unread = notifications.filter((n) => !(n.readBy ?? []).includes(uid));
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      for (const n of unread.slice(0, 50)) {
        batch.update(doc(db, 'notifications', n.id), {
          readBy: arrayUnion(uid),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'notifications');
    }
  };

  const handleDeleteNotif = async (notifId: string) => {
    try {
      await deleteDoc(doc(db, 'notifications', notifId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notifications/${notifId}`);
    }
  };

  const handleDeleteAllNotifs = async () => {
    if (notifications.length === 0) return;
    setDeletingNotifs(true);
    try {
      const batch = writeBatch(db);
      for (const n of notifications.slice(0, 50)) {
        batch.delete(doc(db, 'notifications', n.id));
      }
      await batch.commit();
      setConfirmDeleteAllNotifs(false);
      showToast({
        type: 'success',
        title: t('admin.notifsDeletedToast'),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'notifications');
    } finally {
      setDeletingNotifs(false);
    }
  };

  const handleEnableBrowserNotifications = async () => {
    const res = await requestSystemNotificationPermission();
    setNotifPermission(res);
    if (res === 'granted') {
      void syncAppNotificationBadge(totalUnreadCount, t('app.title'));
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
        totalUnreadCount > 0
          ? t('admin.notifEnabledUnreadBody', { count: totalUnreadCount })
          : t('admin.notifEnabledDefaultBody'),
        'admin-notif-enabled',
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

  if (adminProfile && !isAdminActive) {
    return (
      <div className="min-h-dvh w-full bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-rose-200 bg-white p-6 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-rose-50 flex items-center justify-center text-rose-600">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            {t('admin.assistantSuspendedTitle', {
              status: getRepStatusLabel(adminProfile.status, language),
            })}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {t('admin.assistantSuspendedDesc')}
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

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab)!;

  return (
    <div className="print-layout-root min-h-dvh w-full bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col border-l border-slate-200 bg-white shrink-0">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <BrandMark className="h-9 w-9 shrink-0" badgeCount={totalUnreadCount} />
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">
              {settings?.companyName || t('app.name')}
            </p>
            <p className="text-xs text-slate-500 truncate">
              {isSuperAdmin ? t('role.superAdmin') : t('role.assistant')}
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-teal-300' : 'text-slate-500'}`} />
                <span>{t(item.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-3">
          <div className="text-xs">
            <p className="font-semibold text-slate-900 truncate">
              {adminProfile?.fullName || t('role.adminFallback')}
            </p>
            <p className="text-slate-500 truncate font-mono-num" dir="ltr">
              {adminProfile?.username || adminProfile?.email || user?.email}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{t('app.signOut')}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-white border-l border-slate-200 flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <BrandMark className="h-8 w-8 shrink-0" badgeCount={totalUnreadCount} />
                <span className="text-sm font-bold text-slate-900">{t('app.name')}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-200 p-4 space-y-3">
              <div className="text-xs">
                <p className="font-semibold text-slate-900 truncate">
                  {adminProfile?.fullName || t('role.adminFallback')}{' '}
                  <span className="text-slate-500 font-normal">
                    ({isSuperAdmin ? t('role.superAdmin') : t('role.assistantShort')})
                  </span>
                </p>
                <p className="text-slate-500 truncate font-mono-num" dir="ltr">
                  {adminProfile?.username || adminProfile?.email || user?.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t('app.signOut')}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="print-layout-main flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-xs safe-top">
          <div className="px-4 sm:px-6 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50"
                aria-label={t('app.openMenu')}
              >
                <Menu className="h-5 w-5" />
              </button>
              <BrandMark className="h-8 w-8 shrink-0 lg:hidden" badgeCount={totalUnreadCount} />
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-500 hidden sm:inline">{t('admin.panelTitle')}</span>
                <span className="text-slate-300 hidden sm:inline">/</span>
                <h1 className="font-bold text-slate-900 truncate">{t(activeNav.labelKey)}</h1>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 relative">
              {!settings?.adminWhatsappNumber && (
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer whitespace-nowrap hidden md:inline-block"
                >
                  {t('admin.registerWaPrompt')}
                </button>
              )}

              <LanguageSwitcherButton compact />

              <button
                type="button"
                onClick={() => setBellOpen((prev) => !prev)}
                aria-label={t('admin.notificationsAria')}
                className="relative inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {totalUnreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 px-1 text-[10px] font-bold font-mono-num text-white flex items-center justify-center">
                    {totalUnreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute left-0 top-12 z-50 w-96 max-w-[92vw] rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 bg-slate-50">
                    <span className="text-xs font-bold text-slate-900">
                      {t('admin.notificationsHeader', {
                        count: notifications.length + scheduleAlerts.length,
                      })}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {totalUnreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAllNotifsRead()}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          <span>{t('admin.markAllRead')}</span>
                        </button>
                      )}
                      {notifications.length > 0 &&
                        (confirmDeleteAllNotifs ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingNotifs}
                              onClick={() => void handleDeleteAllNotifs()}
                              className="rounded bg-rose-700 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-800 cursor-pointer"
                            >
                              {deletingNotifs ? '...' : t('admin.deleteShort')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAllNotifs(false)}
                              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 cursor-pointer"
                            >
                              {t('app.no')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAllNotifs(true)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{t('admin.deleteAllNotifs')}</span>
                          </button>
                        ))}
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
                        {t('admin.enableSoundAndScreen')}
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

                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {scheduleAlerts.length > 0 && (
                      <div className="divide-y divide-slate-100 border-b border-slate-200">
                        <div className="bg-slate-50/90 px-4 py-1.5 text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5 text-teal-700" />
                          <span>
                            {t('schedule.adminAlertsSection', { count: scheduleAlerts.length })}
                          </span>
                        </div>
                        {scheduleAlerts.map((alert) => {
                          const copy = getScheduleAlertCopy(
                            alert.milestone,
                            alert.openTime,
                            alert.closeTime
                          );
                          return (
                            <button
                              key={alert.id}
                              type="button"
                              onClick={() => markScheduleAlertRead(alert.id)}
                              className={`w-full text-right px-4 py-2.5 text-xs transition-colors cursor-pointer ${
                                alert.read
                                  ? 'bg-white hover:bg-slate-50'
                                  : 'bg-teal-50/50 hover:bg-teal-50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-0.5">
                                <span
                                  className={
                                    alert.read
                                      ? 'font-semibold text-slate-800'
                                      : 'font-bold text-slate-900'
                                  }
                                >
                                  {copy.title}
                                </span>
                                <span className="font-mono-num text-[11px] text-slate-500 shrink-0">
                                  {alert.timeLabel}
                                </span>
                              </div>
                              <p className="text-slate-600 leading-relaxed">{copy.message}</p>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {notifications.length === 0 && scheduleAlerts.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">
                        {t('admin.noNotifications')}
                      </p>
                    ) : (
                      notifications.map((notif) => {
                        const isRead = uid ? (notif.readBy ?? []).includes(uid) : false;
                        return (
                          <div
                            key={notif.id}
                            className={`flex items-start gap-2 px-4 py-3 text-xs transition-colors ${
                              isRead ? 'bg-white hover:bg-slate-50' : 'bg-teal-50/50 hover:bg-teal-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => void handleMarkNotifRead(notif)}
                              className="flex-1 min-w-0 text-right cursor-pointer"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p
                                  className={`leading-relaxed ${
                                    isRead ? 'text-slate-700' : 'font-bold text-slate-900'
                                  }`}
                                >
                                  {formatNotifMessage(notif)}
                                </p>
                                {!isRead && (
                                  <span className="mt-1 h-2 w-2 rounded-full bg-teal-600 shrink-0" />
                                )}
                              </div>
                              <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 font-mono-num">
                                <span>
                                  {t('admin.notifSummaryMeta', {
                                    date: notif.workingDate,
                                    count: notif.itemCount,
                                    total: notif.totalQuantity,
                                  })}
                                </span>
                                <span>{formatDateTimeDisplay(notif.createdAt)}</span>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteNotif(notif.id)}
                              title={t('admin.deleteNotifAria')}
                              aria-label={t('admin.deleteNotifAria')}
                              className="mt-0.5 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700 cursor-pointer shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <PWAInstallButton compact />
              <span className="hidden sm:inline text-xs font-medium text-slate-600 font-mono-num pr-1">
                {workingDate}
              </span>
            </div>
          </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 w-full min-w-0">
          {notifPermission === 'default' && !notifBannerDismissed && (
            <div className="no-print mb-4 rounded-xl border border-teal-200 bg-teal-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-teal-900 font-semibold">
                <Bell className="h-4 w-4 text-teal-700 shrink-0" />
                <span>{t('admin.notifBannerPrompt')}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleEnableBrowserNotifications()}
                  className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800 cursor-pointer whitespace-nowrap"
                >
                  {t('admin.enableScreenNotifsBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => setNotifBannerDismissed(true)}
                  className="rounded p-1 text-teal-700 hover:bg-teal-100 cursor-pointer"
                  aria-label={t('app.close')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
          {activeTab === 'demand' && (
            <DailyDemandDashboard
              workingDate={workingDate}
              onChangeWorkingDate={setWorkingDate}
              brands={brands}
              products={products}
              cities={cities}
              representatives={representatives}
              submissions={submissions}
              submissionsLoading={submissionsLoading}
              dailyPeriod={dailyPeriod}
            />
          )}
          {activeTab === 'repOrders' && (
            <RepOrdersByDateView
              representatives={representatives}
              brands={brands}
              products={products}
              cities={cities}
              settings={settings}
            />
          )}
          {activeTab === 'monitoring' && (
            <MonitoringView
              brands={brands}
              products={products}
              cities={cities}
              representatives={representatives}
              settings={settings}
            />
          )}
          {activeTab === 'brands' && <BrandManager brands={brands} products={products} />}
          {activeTab === 'products' && (
            <ProductManager brands={brands} products={products} settings={settings} />
          )}
          {activeTab === 'reps' && (
            <RepManager
              representatives={representatives}
              cities={cities}
              brands={brands}
              products={products}
            />
          )}
          {activeTab === 'assistants' && <AdminAssistantsManager admins={admins} />}
          {activeTab === 'reports' && (
            <ReportsView
              workingDate={workingDate}
              onChangeWorkingDate={setWorkingDate}
              brands={brands}
              products={products}
              cities={cities}
              submissions={submissions}
              settings={settings}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              cities={cities}
              brands={brands}
              products={products}
              representatives={representatives}
            />
          )}
        </main>
      </div>
    </div>
  );
}
