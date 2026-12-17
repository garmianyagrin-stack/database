import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  DatabaseBackup,
  Globe,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { checkForAppUpdateNow } from '../../lib/appUpdater';
import { syncServerOrderSchedule } from '../../lib/backgroundPush';
import { exportCatalogBackupToExcel } from '../../lib/exports';
import {
  DEFAULT_ORDER_CLOSE_TIME,
  DEFAULT_ORDER_OPEN_TIME,
  evaluateOrderSchedule,
  resolveOrderScheduleConfig,
} from '../../lib/orderSchedule';
import {
  DEFAULT_PRODUCT_TYPES,
  resolveProductTypes,
  sanitizeProductTypeList,
} from '../../lib/productTypes';
import {
  DEFAULT_WHATSAPP_AUTO_SEND_MODE,
  resolveWhatsAppDesignConfig,
} from '../../lib/whatsappTemplate';
import {
  normalizeCatalogText,
  normalizeWhatsAppGroupLink,
  normalizeWhatsappDigits,
  playNotificationSound,
  showSystemNotification,
} from '../../lib/utils';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { LanguageSettingsCard } from '../LanguageSettingsCard';
import { NotificationSoundSettingsCard } from '../NotificationSoundSettingsCard';
import { WhatsAppMessageDesignerCard } from './WhatsAppMessageDesignerCard';
import {
  BLUEPRINT_LIMITS,
  type Brand,
  type City,
  type GlobalSettings,
  type Product,
  type ProductTypeDefinition,
  type Representative,
  type WhatsAppAutoSendMode,
} from '../../types/domain';

interface SettingsViewProps {
  settings: GlobalSettings | null;
  cities: City[];
  brands: Brand[];
  products: Product[];
  representatives: Representative[];
}

type CityStatusFilter = 'all' | 'active' | 'inactive';
type SettingsTabId = 'whatsapp' | 'schedule' | 'catalog' | 'general';

export function SettingsView({
  settings,
  cities,
  brands,
  products,
  representatives,
}: SettingsViewProps) {
  const { user, notificationPrefs } = useAuth();
  const { language, t } = useLanguage();
  const { showToast } = useToast();

  const resolvedSchedule = useMemo(() => resolveOrderScheduleConfig(settings), [settings]);

  const [activeTab, setActiveTab] = useState<SettingsTabId>('whatsapp');

  const [whatsappNumber, setWhatsappNumber] = useState(settings?.adminWhatsappNumber ?? '');
  const [companyName, setCompanyName] = useState(settings?.companyName ?? 'شەهریار ستۆریج');
  const [whatsappDefaultGroupLink, setWhatsappDefaultGroupLink] = useState(
    settings?.whatsappDefaultGroupLink ?? ''
  );
  const [whatsappWebhookUrl, setWhatsappWebhookUrl] = useState(settings?.whatsappWebhookUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [savingWaDesign, setSavingWaDesign] = useState(false);
  const [copiedWaLink, setCopiedWaLink] = useState(false);

  // Order Registration Schedule state
  const [orderScheduleEnabled, setOrderScheduleEnabled] = useState(resolvedSchedule.enabled);
  const [orderOpenTime, setOrderOpenTime] = useState(resolvedSchedule.openTime);
  const [orderCloseTime, setOrderCloseTime] = useState(resolvedSchedule.closeTime);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [clockTick, setClockTick] = useState(() => Date.now());

  // Multilingual Product Types state
  const [productTypeRows, setProductTypeRows] = useState<ProductTypeDefinition[]>(() =>
    resolveProductTypes(settings)
  );
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeAr, setNewTypeAr] = useState('');
  const [newTypeBad, setNewTypeBad] = useState('');
  const [savingProductTypes, setSavingProductTypes] = useState(false);

  const [confirmDeleteSettings, setConfirmDeleteSettings] = useState(false);

  // Cities state
  const [cityName, setCityName] = useState('');
  const [addingCity, setAddingCity] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const [cityFilter, setCityFilter] = useState<CityStatusFilter>('all');
  const [editingCityId, setEditingCityId] = useState<string | null>(null);
  const [editingCityName, setEditingCityName] = useState('');
  const [confirmDeleteCityId, setConfirmDeleteCityId] = useState<string | null>(null);

  // System update check state
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setClockTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (settings) {
      setWhatsappNumber(settings.adminWhatsappNumber);
      setCompanyName(settings.companyName);
      setWhatsappDefaultGroupLink(settings.whatsappDefaultGroupLink ?? '');
      setWhatsappWebhookUrl(settings.whatsappWebhookUrl ?? '');
    } else {
      setWhatsappNumber('');
      setCompanyName('شەهریار ستۆریج');
      setWhatsappDefaultGroupLink('');
      setWhatsappWebhookUrl('');
    }
    const nextSched = resolveOrderScheduleConfig(settings);
    setOrderScheduleEnabled(nextSched.enabled);
    setOrderOpenTime(nextSched.openTime);
    setOrderCloseTime(nextSched.closeTime);
    setProductTypeRows(resolveProductTypes(settings));
  }, [settings]);

  const previewScheduleConfig = useMemo(
    () =>
      resolveOrderScheduleConfig({
        orderScheduleEnabled,
        orderOpenTime,
        orderCloseTime,
      }),
    [orderScheduleEnabled, orderOpenTime, orderCloseTime]
  );

  const liveScheduleEval = useMemo(
    () => evaluateOrderSchedule(new Date(clockTick), previewScheduleConfig),
    [clockTick, previewScheduleConfig]
  );

  const activeCitiesCount = useMemo(() => cities.filter((c) => c.isActive).length, [cities]);
  const inactiveCitiesCount = cities.length - activeCitiesCount;

  const filteredCities = useMemo(() => {
    const q = cityQuery.trim().toLowerCase();
    return cities.filter((city) => {
      if (cityFilter === 'active' && !city.isActive) return false;
      if (cityFilter === 'inactive' && city.isActive) return false;
      if (q && !city.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [cities, cityQuery, cityFilter]);

  const buildGlobalSettingsPayload = (
    overrides: Partial<{
      adminWhatsappNumber: string;
      companyName: string;
      whatsappWebhookUrl: string;
      whatsappDefaultGroupLink: string;
      whatsappMessageTemplate: string;
      whatsappItemTemplate: string;
      whatsappAutoSendMode: WhatsAppAutoSendMode;
      orderScheduleEnabled: boolean;
      orderOpenTime: string;
      orderCloseTime: string;
      productTypes: ProductTypeDefinition[];
    }>
  ) => {
    const currentSched = resolveOrderScheduleConfig(settings);
    const currentWaDesign = resolveWhatsAppDesignConfig(settings, language);
    const fallbackCompany = (
      settings?.companyName ||
      companyName.trim() ||
      'شەهریار ستۆریج'
    ).slice(0, 80);

    return {
      adminWhatsappNumber: overrides.adminWhatsappNumber ?? settings?.adminWhatsappNumber ?? '',
      companyName: (overrides.companyName ?? fallbackCompany).slice(0, 80),
      whatsappWebhookUrl: overrides.whatsappWebhookUrl ?? settings?.whatsappWebhookUrl ?? '',
      whatsappDefaultGroupLink:
        overrides.whatsappDefaultGroupLink ?? settings?.whatsappDefaultGroupLink ?? '',
      whatsappMessageTemplate:
        overrides.whatsappMessageTemplate ?? settings?.whatsappMessageTemplate ?? '',
      whatsappItemTemplate:
        overrides.whatsappItemTemplate ?? settings?.whatsappItemTemplate ?? '',
      whatsappAutoSendMode:
        overrides.whatsappAutoSendMode ??
        currentWaDesign.autoSendMode ??
        DEFAULT_WHATSAPP_AUTO_SEND_MODE,
      orderScheduleEnabled: overrides.orderScheduleEnabled ?? currentSched.enabled,
      orderOpenTime: overrides.orderOpenTime ?? currentSched.openTime,
      orderCloseTime: overrides.orderCloseTime ?? currentSched.closeTime,
      productTypes: overrides.productTypes ?? resolveProductTypes(settings),
      updatedBy: user!.uid,
      updatedAt: serverTimestamp(),
    };
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const cleanedPhone = whatsappNumber.trim().replace(/[\s\-()]/g, '');
    if (cleanedPhone && !BLUEPRINT_LIMITS.WHATSAPP_REGEX.test(cleanedPhone)) {
      showToast({
        type: 'error',
        title: t('settings.invalidWaTitle'),
        description: t('settings.invalidWaDesc'),
      });
      return;
    }

    const rawDefaultGroup = whatsappDefaultGroupLink.trim();
    const cleanedDefaultGroup = rawDefaultGroup
      ? normalizeWhatsAppGroupLink(rawDefaultGroup)
      : '';
    if (
      rawDefaultGroup &&
      (!cleanedDefaultGroup ||
        !BLUEPRINT_LIMITS.HTTPS_URL_REGEX.test(cleanedDefaultGroup) ||
        cleanedDefaultGroup.length > BLUEPRINT_LIMITS.WHATSAPP_GROUP_LINK_MAX)
    ) {
      showToast({
        type: 'error',
        title: t('settings.invalidGroupLinkTitle'),
        description: t('settings.invalidWebhookDesc'),
      });
      return;
    }

    const cleanedWebhook = whatsappWebhookUrl.trim();
    if (
      cleanedWebhook &&
      (!BLUEPRINT_LIMITS.HTTPS_URL_REGEX.test(cleanedWebhook) ||
        cleanedWebhook.length > BLUEPRINT_LIMITS.WHATSAPP_WEBHOOK_URL_MAX)
    ) {
      showToast({
        type: 'error',
        title: t('settings.invalidWebhookTitle'),
        description: t('settings.invalidWebhookDesc'),
      });
      return;
    }

    const cleanCompany = companyName.trim() || 'شەهریار ستۆریج';

    setSaving(true);
    try {
      await setDoc(
        doc(db, 'settings', 'global'),
        buildGlobalSettingsPayload({
          adminWhatsappNumber: cleanedPhone,
          companyName: cleanCompany,
          whatsappDefaultGroupLink: cleanedDefaultGroup ?? '',
          whatsappWebhookUrl: cleanedWebhook,
        })
      );
      showToast({
        type: 'success',
        title: t('settings.savedTitle'),
        description: t('settings.savedDesc'),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWhatsAppDesign = async (payload: {
    whatsappMessageTemplate: string;
    whatsappItemTemplate: string;
    whatsappAutoSendMode: WhatsAppAutoSendMode;
  }) => {
    if (!user) return;
    setSavingWaDesign(true);
    try {
      await setDoc(
        doc(db, 'settings', 'global'),
        buildGlobalSettingsPayload({
          whatsappMessageTemplate: payload.whatsappMessageTemplate.slice(
            0,
            BLUEPRINT_LIMITS.WHATSAPP_TEMPLATE_MAX
          ),
          whatsappItemTemplate: payload.whatsappItemTemplate.slice(
            0,
            BLUEPRINT_LIMITS.WHATSAPP_ITEM_TEMPLATE_MAX
          ),
          whatsappAutoSendMode: payload.whatsappAutoSendMode,
        })
      );
      showToast({
        type: 'success',
        title: t('waDesigner.savedTitle'),
        description: t('waDesigner.savedDesc'),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSavingWaDesign(false);
    }
  };

  const handleSaveSchedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const cleanOpen = orderOpenTime.trim();
    const cleanClose = orderCloseTime.trim();
    if (
      !BLUEPRINT_LIMITS.TIME_HHMM_REGEX.test(cleanOpen) ||
      !BLUEPRINT_LIMITS.TIME_HHMM_REGEX.test(cleanClose) ||
      cleanOpen === cleanClose
    ) {
      showToast({
        type: 'error',
        title: t('schedule.invalidTimesTitle'),
        description: t('schedule.invalidTimesDesc'),
      });
      return;
    }

    setSavingSchedule(true);
    try {
      await setDoc(
        doc(db, 'settings', 'global'),
        buildGlobalSettingsPayload({
          orderScheduleEnabled,
          orderOpenTime: cleanOpen,
          orderCloseTime: cleanClose,
        })
      );
      void syncServerOrderSchedule({
        user,
        enabled: orderScheduleEnabled,
        openTime: cleanOpen,
        closeTime: cleanClose,
      });
      showToast({
        type: 'success',
        title: t('schedule.savedTitle'),
        description: orderScheduleEnabled
          ? t('schedule.savedDesc', { openTime: cleanOpen, closeTime: cleanClose })
          : t('schedule.disabledSavedDesc'),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleUpdateTypeField = (
    idx: number,
    field: 'name' | 'name_ar' | 'name_bad',
    value: string
  ) => {
    setProductTypeRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const handleAddProductTypeRow = () => {
    const cleanName = newTypeName.trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    const cleanAr = newTypeAr.trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    const cleanBad = newTypeBad.trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX);
    if (!cleanName) {
      showToast({
        type: 'error',
        title: t('settings.typesInvalidTitle'),
        description: t('settings.typesInvalidDesc'),
      });
      return;
    }
    if (productTypeRows.length >= BLUEPRINT_LIMITS.MAX_PRODUCT_TYPES) {
      showToast({
        type: 'error',
        title: t('settings.typesMaxReached'),
      });
      return;
    }
    const normNew = normalizeCatalogText(cleanName);
    if (
      productTypeRows.some(
        (r) =>
          normalizeCatalogText(r.key) === normNew || normalizeCatalogText(r.name) === normNew
      )
    ) {
      showToast({
        type: 'error',
        title: t('settings.typesDuplicateTitle'),
        description: cleanName,
      });
      return;
    }
    setProductTypeRows((prev) => [
      ...prev,
      { key: cleanName, name: cleanName, name_ar: cleanAr, name_bad: cleanBad },
    ]);
    setNewTypeName('');
    setNewTypeAr('');
    setNewTypeBad('');
  };

  const handleRemoveProductTypeRow = (idx: number) => {
    setProductTypeRows((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const handleSaveProductTypes = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const hasEmptyName = productTypeRows.some((r) => !r.name.trim());
    if (hasEmptyName || productTypeRows.length === 0) {
      showToast({
        type: 'error',
        title: t('settings.typesInvalidTitle'),
        description: t('settings.typesInvalidDesc'),
      });
      return;
    }

    const cleanedTypes = sanitizeProductTypeList(productTypeRows);
    if (cleanedTypes.length === 0) {
      showToast({
        type: 'error',
        title: t('settings.typesInvalidTitle'),
        description: t('settings.typesInvalidDesc'),
      });
      return;
    }

    setSavingProductTypes(true);
    try {
      await setDoc(
        doc(db, 'settings', 'global'),
        buildGlobalSettingsPayload({
          productTypes: cleanedTypes,
        })
      );
      showToast({
        type: 'success',
        title: t('settings.typesSavedTitle'),
        description: t('settings.typesSavedDesc'),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSavingProductTypes(false);
    }
  };

  const handleTestScheduleAlert = () => {
    const isSilent = notificationPrefs.soundId === 'silent' || notificationPrefs.volume <= 0;
    const title = t('schedule.alert.preOpen30Title', {
      openTime: previewScheduleConfig.openTime,
    });
    const message = t('schedule.alert.preOpen30Msg', {
      openTime: previewScheduleConfig.openTime,
      closeTime: previewScheduleConfig.closeTime,
    });
    playNotificationSound(notificationPrefs.soundId, notificationPrefs.volume);
    showToast({ type: 'info', title, description: message });
    void showSystemNotification(title, message, `schedule-test-${Date.now()}`, {
      silent: isSilent,
      lang: language,
    });
  };

  const handleCopyWaLink = async (digits: string) => {
    try {
      await navigator.clipboard.writeText(`https://wa.me/${digits}`);
      setCopiedWaLink(true);
      showToast({ type: 'success', title: t('settings.linkCopiedToast') });
      setTimeout(() => setCopiedWaLink(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleAddCity = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    // Support adding either a single city or multiple comma-separated cities in one step
    const rawEntries = cityName
      .split(/[,،\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (rawEntries.length === 0) {
      showToast({ type: 'error', title: t('settings.invalidCityTitle') });
      return;
    }

    const existingSet = new Set(cities.map((c) => c.normalizedName));
    const uniqueToAdd: { name: string; normalizedName: string }[] = [];

    for (const entry of rawEntries) {
      if (entry.length > BLUEPRINT_LIMITS.CITY_NAME_MAX) {
        showToast({ type: 'error', title: t('settings.invalidCityTitle'), description: entry });
        return;
      }
      const norm = normalizeCatalogText(entry);
      if (!existingSet.has(norm)) {
        existingSet.add(norm);
        uniqueToAdd.push({ name: entry, normalizedName: norm });
      }
    }

    if (uniqueToAdd.length === 0) {
      showToast({
        type: 'error',
        title: t('settings.duplicateCityTitle'),
        description: rawEntries[0],
      });
      return;
    }

    setAddingCity(true);
    try {
      await Promise.all(
        uniqueToAdd.map((item) =>
          addDoc(collection(db, 'cities'), {
            name: item.name,
            normalizedName: item.normalizedName,
            isActive: true,
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        )
      );
      setCityName('');
      if (uniqueToAdd.length === 1) {
        showToast({
          type: 'success',
          title: t('settings.cityAddedTitle'),
          description: uniqueToAdd[0].name,
        });
      } else {
        showToast({
          type: 'success',
          title: t('settings.citiesBulkAddedTitle', { count: uniqueToAdd.length }),
          description: uniqueToAdd.map((x) => x.name).join(' · '),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'cities');
    } finally {
      setAddingCity(false);
    }
  };

  const handleSaveCityEdit = async (city: City) => {
    const cleanName = editingCityName.trim();
    const normalizedName = normalizeCatalogText(cleanName);
    if (!cleanName || cleanName.length > BLUEPRINT_LIMITS.CITY_NAME_MAX) {
      showToast({ type: 'error', title: t('settings.invalidCityTitle') });
      return;
    }
    if (cities.some((c) => c.id !== city.id && c.normalizedName === normalizedName)) {
      showToast({ type: 'error', title: t('settings.duplicateCityEditTitle') });
      return;
    }
    try {
      await updateDoc(doc(db, 'cities', city.id), {
        name: cleanName,
        normalizedName,
        updatedAt: serverTimestamp(),
      });
      setEditingCityId(null);
      showToast({ type: 'success', title: t('settings.cityUpdatedTitle') });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `cities/${city.id}`);
    }
  };

  const handleToggleCity = async (city: City) => {
    try {
      await updateDoc(doc(db, 'cities', city.id), {
        isActive: !city.isActive,
        updatedAt: serverTimestamp(),
      });
      showToast({
        type: 'success',
        title: city.isActive ? t('settings.cityDeactivatedTitle') : t('settings.cityActivatedTitle'),
        description: city.name,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `cities/${city.id}`);
    }
  };

  const handleDeleteCity = async (city: City) => {
    try {
      await deleteDoc(doc(db, 'cities', city.id));
      setConfirmDeleteCityId(null);
      if (editingCityId === city.id) setEditingCityId(null);
      showToast({
        type: 'success',
        title: t('settings.cityDeletedTitle'),
        description: city.name,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `cities/${city.id}`);
    }
  };

  const handleDeleteGlobalSettings = async () => {
    setSaving(true);
    try {
      await deleteDoc(doc(db, 'settings', 'global'));
      setConfirmDeleteSettings(false);
      setWhatsappNumber('');
      setCompanyName('شەهریار ستۆریج');
      setWhatsappDefaultGroupLink('');
      setWhatsappWebhookUrl('');
      setOrderScheduleEnabled(true);
      setOrderOpenTime(DEFAULT_ORDER_OPEN_TIME);
      setOrderCloseTime(DEFAULT_ORDER_CLOSE_TIME);
      setProductTypeRows(DEFAULT_PRODUCT_TYPES);
      showToast({
        type: 'success',
        title: t('settings.deletedTitle'),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'settings/global');
    } finally {
      setSaving(false);
    }
  };

  const handleBackupCatalog = () => {
    exportCatalogBackupToExcel({
      companyName: settings?.companyName || companyName || t('app.name'),
      brands,
      products,
      cities,
      representatives,
      settings,
      lang: language,
    });
    showToast({ type: 'success', title: t('settings.backupDownloadedToast') });
  };

  const handleCheckUpdateNow = async () => {
    setCheckingUpdate(true);
    try {
      const result = await checkForAppUpdateNow();
      if (result === 'up_to_date') {
        showToast({ type: 'success', title: t('settings.upToDateToast') });
      } else if (result === 'offline') {
        showToast({ type: 'info', title: t('settings.offlineUpdateToast') });
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const previewDigits = normalizeWhatsappDigits(whatsappNumber);

  const scheduleStatusText = !orderScheduleEnabled
    ? t('schedule.statusDisabled')
    : liveScheduleEval.isOpenNow
      ? t('schedule.statusOpenNow', {
          openTime: previewScheduleConfig.openTime,
          closeTime: previewScheduleConfig.closeTime,
        })
      : t('schedule.statusClosedNow', {
          openTime: previewScheduleConfig.openTime,
        });

  const scheduleStatusClass = !orderScheduleEnabled
    ? 'text-slate-600'
    : liveScheduleEval.isOpenNow
      ? 'text-emerald-700'
      : 'text-rose-700';

  const milestoneRows = [
    {
      id: 'pre_open_30',
      label: t('schedule.milestonePreOpen30'),
      time: previewScheduleConfig.preOpen30Time,
      accent: 'text-teal-700',
    },
    {
      id: 'open_now',
      label: t('schedule.milestoneOpenNow'),
      time: previewScheduleConfig.openTime,
      accent: 'text-emerald-700',
    },
    {
      id: 'pre_close_90',
      label: t('schedule.milestonePreClose90'),
      time: previewScheduleConfig.preClose90Time ?? '—',
      accent: 'text-amber-700',
    },
    {
      id: 'pre_close_15',
      label: t('schedule.milestonePreClose15'),
      time: previewScheduleConfig.preClose15Time ?? '—',
      accent: 'text-rose-700',
    },
    {
      id: 'closed_now',
      label: t('schedule.milestoneClosedNow'),
      time: previewScheduleConfig.closeTime,
      accent: 'text-rose-800',
    },
  ];

  const settingsTabs: {
    id: SettingsTabId;
    label: string;
    icon: typeof MessageSquare;
  }[] = [
    { id: 'whatsapp', label: t('settings.tabWhatsapp'), icon: MessageSquare },
    { id: 'schedule', label: t('settings.tabSchedule'), icon: Clock },
    { id: 'catalog', label: t('settings.tabCatalog'), icon: Tags },
    { id: 'general', label: t('settings.tabGeneral'), icon: Globe },
  ];

  return (
    <div className="w-full space-y-6">
      {/* Settings Section Tabs */}
      <div
        role="tablist"
        aria-label={t('admin.nav.settings')}
        className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5"
      >
        {settingsTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: WhatsApp Message Designer & Connection Settings */}
      {activeTab === 'whatsapp' && (
        <div className="space-y-6">
          <WhatsAppMessageDesignerCard
            settings={settings}
            brands={brands}
            products={products}
            cities={cities}
            companyName={companyName}
            saving={savingWaDesign}
            onSaveDesign={handleSaveWhatsAppDesign}
          />

          {/* WhatsApp & Company Settings */}
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start gap-3 mb-5">
              <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-700 border border-emerald-200 shrink-0">
                <MessageSquare className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">{t('settings.waTitle')}</h2>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  {t('settings.waDesc')}
                </p>
              </div>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="admin-wa"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t('settings.waPhoneLabel')}
                  </label>
                  <input
                    id="admin-wa"
                    type="tel"
                    dir="ltr"
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="+9647501234567"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                  <p className="mt-1.5 text-xs text-slate-500">
                    {t('settings.waPhoneHintPrefix')}{' '}
                    <span className="font-mono-num" dir="ltr">
                      +9647501234567
                    </span>{' '}
                    {t('settings.waPhoneHintOr')}{' '}
                    <span className="font-mono-num" dir="ltr">
                      9647701234567
                    </span>{' '}
                    {t('settings.waPhoneHintSuffix')}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="company-name"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t('settings.companyNameLabel')}
                  </label>
                  <input
                    id="company-name"
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    maxLength={80}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="wa-default-group"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t('settings.defaultGroupLabel')}
                  </label>
                  <input
                    id="wa-default-group"
                    type="url"
                    dir="ltr"
                    value={whatsappDefaultGroupLink}
                    onChange={(e) => setWhatsappDefaultGroupLink(e.target.value)}
                    maxLength={BLUEPRINT_LIMITS.WHATSAPP_GROUP_LINK_MAX}
                    placeholder={t('settings.defaultGroupPlaceholder')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                  <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
                    {t('settings.defaultGroupHint')}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="wa-webhook"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t('settings.webhookLabel')}
                  </label>
                  <input
                    id="wa-webhook"
                    type="url"
                    dir="ltr"
                    value={whatsappWebhookUrl}
                    onChange={(e) => setWhatsappWebhookUrl(e.target.value)}
                    maxLength={BLUEPRINT_LIMITS.WHATSAPP_WEBHOOK_URL_MAX}
                    placeholder={t('settings.webhookPlaceholder')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                  <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
                    {t('settings.webhookHint')}
                  </p>
                </div>
              </div>

              {previewDigits.length >= 7 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-emerald-700 min-w-0">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span className="shrink-0">{t('settings.preparedLink')}</span>
                    <span className="font-mono-num text-slate-700 truncate" dir="ltr">
                      https://wa.me/{previewDigits}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyWaLink(previewDigits)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                    >
                      {copiedWaLink ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{t('settings.copyLinkBtn')}</span>
                    </button>
                    <a
                      href={`https://wa.me/${previewDigits}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-teal-700 hover:underline whitespace-nowrap"
                    >
                      {t('settings.testBtn')}
                    </a>
                  </div>
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Save className="h-4 w-4" />
                  <span>{saving ? t('soundCard.savingBtn') : t('settings.saveBtn')}</span>
                </button>

                {settings &&
                  (confirmDeleteSettings ? (
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-rose-700">
                        {t('app.confirmQuestion')}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteGlobalSettings()}
                        disabled={saving}
                        className="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
                      >
                        {t('app.yesDelete')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSettings(false)}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        {t('app.no')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteSettings(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t('demand.deleteRecordBtn')}</span>
                    </button>
                  ))}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: Order Schedule & Notification Sound */}
      {activeTab === 'schedule' && (
        <div className="space-y-6">
          {/* Order Registration Opening/Closing Hours & Automatic Notifications */}
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 mb-5">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-teal-50 p-2.5 text-teal-700 border border-teal-200 shrink-0">
                  <Clock className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">{t('schedule.cardTitle')}</h2>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed max-w-3xl">
                    {t('schedule.cardDesc')}
                  </p>
                </div>
              </div>
              <div className={`text-xs font-bold shrink-0 font-mono-num ${scheduleStatusClass}`}>
                {scheduleStatusText}
              </div>
            </div>

            <form onSubmit={handleSaveSchedule} className="space-y-5">
              <label className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={orderScheduleEnabled}
                  onChange={(e) => setOrderScheduleEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                />
                <span className="text-sm font-semibold text-slate-900">
                  {t('schedule.enableLabel')}
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="order-open-time"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t('schedule.openTimeLabel')}
                  </label>
                  <input
                    id="order-open-time"
                    type="time"
                    dir="ltr"
                    value={orderOpenTime}
                    disabled={!orderScheduleEnabled}
                    onChange={(e) => setOrderOpenTime(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base font-bold font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="order-close-time"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t('schedule.closeTimeLabel')}
                  </label>
                  <input
                    id="order-close-time"
                    type="time"
                    dir="ltr"
                    value={orderCloseTime}
                    disabled={!orderScheduleEnabled}
                    onChange={(e) => setOrderCloseTime(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base font-bold font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
              </div>

              <div
                className={`rounded-lg border border-slate-200 bg-slate-50/60 overflow-hidden transition-opacity ${
                  orderScheduleEnabled ? 'opacity-100' : 'opacity-50'
                }`}
              >
                <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700">
                  {t('schedule.alertsPreviewTitle')}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
                  {milestoneRows.map((item) => (
                    <div key={item.id} className="p-3.5 space-y-1">
                      <p className="text-[11px] font-medium text-slate-600 leading-snug">
                        {item.label}
                      </p>
                      <p className={`text-base font-bold font-mono-num ${item.accent}`} dir="ltr">
                        {item.time}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="submit"
                  disabled={savingSchedule}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Save className="h-4 w-4" />
                  <span>{savingSchedule ? t('soundCard.savingBtn') : t('schedule.saveBtn')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleTestScheduleAlert}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <BellRing className="h-4 w-4 text-teal-700" />
                  <span>{t('schedule.testAlertBtn')}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Personal Notification Sound & Volume Settings (Admin & Assistants) */}
          <NotificationSoundSettingsCard />
        </div>
      )}

      {/* TAB 3: Product Types & Cities Registry */}
      {activeTab === 'catalog' && (
        <div className="space-y-6">
          {/* Multilingual Product Types Editor (Sorani / Arabic / Badini) */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-slate-100 p-2.5 text-slate-700 border border-slate-200 shrink-0">
                  <Tags className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">{t('settings.typesTitle')}</h2>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed max-w-3xl">
                    {t('settings.typesDesc')}
                  </p>
                </div>
              </div>
              <span className="text-xs font-semibold text-slate-500 font-mono-num shrink-0">
                {t('settings.typesCountLabel', { count: productTypeRows.length })}
              </span>
            </div>

            <form onSubmit={handleSaveProductTypes}>
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4 w-10 text-center">#</th>
                      <th className="py-2.5 px-4">{t('settings.typesColCkb')}</th>
                      <th className="py-2.5 px-4">{t('settings.typesColAr')}</th>
                      <th className="py-2.5 px-4">{t('settings.typesColBad')}</th>
                      <th className="py-2.5 px-4 w-14 text-left" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {productTypeRows.map((row, idx) => (
                      <tr key={row.key} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-2.5 px-4 text-center text-xs font-mono-num text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-4">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) => handleUpdateTypeField(idx, 'name', e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX}
                            required
                            aria-label={`${t('settings.typesColCkb')} ${idx + 1}`}
                            className="w-full min-w-[140px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                          />
                        </td>
                        <td className="py-2.5 px-4">
                          <input
                            type="text"
                            value={row.name_ar ?? ''}
                            onChange={(e) => handleUpdateTypeField(idx, 'name_ar', e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX}
                            placeholder={t('settings.typesArPlaceholder')}
                            aria-label={`${t('settings.typesColAr')} ${idx + 1}`}
                            className="w-full min-w-[140px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                          />
                        </td>
                        <td className="py-2.5 px-4">
                          <input
                            type="text"
                            value={row.name_bad ?? ''}
                            onChange={(e) => handleUpdateTypeField(idx, 'name_bad', e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX}
                            placeholder={t('settings.typesBadPlaceholder')}
                            aria-label={`${t('settings.typesColBad')} ${idx + 1}`}
                            className="w-full min-w-[140px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                          />
                        </td>
                        <td className="py-2.5 px-4 text-left">
                          <button
                            type="button"
                            disabled={productTypeRows.length <= 1}
                            onClick={() => handleRemoveProductTypeRow(idx)}
                            aria-label={t('app.delete')}
                            title={t('app.delete')}
                            className="inline-flex items-center justify-center rounded-md border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100 disabled:opacity-35 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="border-t border-slate-200 bg-slate-50/70 px-6 py-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <div className="sm:col-span-4">
                    <input
                      type="text"
                      value={newTypeName}
                      onChange={(e) => setNewTypeName(e.target.value)}
                      maxLength={BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX}
                      placeholder={t('settings.typesAddPlaceholder')}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <input
                      type="text"
                      value={newTypeAr}
                      onChange={(e) => setNewTypeAr(e.target.value)}
                      maxLength={BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX}
                      placeholder={t('settings.typesArPlaceholder')}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <input
                      type="text"
                      value={newTypeBad}
                      onChange={(e) => setNewTypeBad(e.target.value)}
                      maxLength={BLUEPRINT_LIMITS.PRODUCT_TYPE_MAX}
                      placeholder={t('settings.typesBadPlaceholder')}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      onClick={handleAddProductTypeRow}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('settings.typesAddBtn')}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-start">
                  <button
                    type="submit"
                    disabled={savingProductTypes}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Save className="h-4 w-4" />
                    <span>
                      {savingProductTypes ? t('soundCard.savingBtn') : t('settings.typesSaveBtn')}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Cities Registry with Search, Status Filter & Comma Multi-Add */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="p-6 border-b border-slate-200 space-y-4">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-teal-50 p-2.5 text-teal-700 border border-teal-200 shrink-0">
                  <MapPin className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">{t('settings.citiesTitle')}</h2>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    {t('settings.citiesDesc')}
                  </p>
                </div>
              </div>

              <form onSubmit={handleAddCity} className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={cityName}
                    onChange={(e) => setCityName(e.target.value)}
                    placeholder={t('settings.cityPlaceholder')}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                    required
                  />
                  <button
                    type="submit"
                    disabled={addingCity}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{addingCity ? '...' : t('settings.addCityBtn')}</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">{t('settings.cityBulkHint')}</p>
              </form>

              {cities.length > 0 && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={cityQuery}
                      onChange={(e) => setCityQuery(e.target.value)}
                      placeholder={t('settings.citySearchPlaceholder')}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-8 pl-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-600 focus:outline-none"
                    />
                  </div>

                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0">
                    {(
                      [
                        { id: 'all', label: t('settings.cityFilterAll') },
                        { id: 'active', label: t('settings.cityFilterActive') },
                        { id: 'inactive', label: t('settings.cityFilterInactive') },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setCityFilter(item.id)}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          cityFilter === item.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-semibold">{t('settings.registeredCitiesLabel')}</span>
              <span className="font-mono-num">
                {t('settings.citiesCount', { count: cities.length })} ·{' '}
                {t('settings.citiesStatusSummary', {
                  active: activeCitiesCount,
                  inactive: inactiveCitiesCount,
                })}
              </span>
            </div>

            {cities.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">{t('settings.noCities')}</div>
            ) : filteredCities.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {t('settings.citiesNoMatch')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                {filteredCities.map((city) => {
                  const isEditing = editingCityId === city.id;
                  const isConfirmDelete = confirmDeleteCityId === city.id;
                  return (
                    <div
                      key={city.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 hover:bg-slate-50/70 transition-colors"
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-2 flex-1">
                          <input
                            type="text"
                            value={editingCityName}
                            onChange={(e) => setEditingCityName(e.target.value)}
                            maxLength={BLUEPRINT_LIMITS.CITY_NAME_MAX}
                            className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-teal-600 focus:outline-none"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveCityEdit(city)}
                            className="rounded-md bg-emerald-600 p-1.5 text-white hover:bg-emerald-700 cursor-pointer"
                            aria-label={t('app.save')}
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCityId(null)}
                            className="rounded-md border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                            aria-label={t('app.discard')}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {city.name}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={`text-xs font-medium ${
                                city.isActive ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {city.isActive ? t('app.active') : t('app.inactive')}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            {isConfirmDelete ? (
                              <>
                                <span className="text-xs font-semibold text-rose-700">
                                  {t('app.confirmQuestion')}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteCity(city)}
                                  className="rounded-md bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
                                >
                                  {t('app.yes')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCityId(null)}
                                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
                                >
                                  {t('app.no')}
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCityId(city.id);
                                    setEditingCityName(city.name);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  <span>{t('app.edit')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleCity(city)}
                                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                                    city.isActive
                                      ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                      : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  }`}
                                >
                                  <Power className="h-3.5 w-3.5" />
                                  <span>
                                    {city.isActive ? t('app.deactivate') : t('app.activate')}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCityId(city.id)}
                                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>{t('app.delete')}</span>
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Language & System Tools */}
      {activeTab === 'general' && (
        <div className="space-y-6">
          {/* Personal Language Preference (Isolated per Admin / Assistant Account) */}
          <LanguageSettingsCard />

          {/* System Tools & Complete Data Backup */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-slate-100 p-2.5 text-slate-700 border border-slate-200 shrink-0">
                  <DatabaseBackup className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">{t('settings.toolsTitle')}</h2>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    {t('settings.toolsDesc')}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleBackupCatalog}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <DatabaseBackup className="h-4 w-4" />
                  <span>{t('settings.backupCatalogBtn')}</span>
                </button>
                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={() => void handleCheckUpdateNow()}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`h-4 w-4 ${checkingUpdate ? 'animate-spin' : ''}`} />
                  <span>
                    {checkingUpdate ? t('settings.checkingUpdateBtn') : t('settings.checkUpdateBtn')}
                  </span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 border-t border-slate-200 pt-4">
              <div className="py-2 sm:py-0 sm:px-4 first:pr-0">
                <p className="text-xs text-slate-500">{t('settings.statBrands')}</p>
                <p className="mt-0.5 text-xl font-bold text-slate-900 font-mono-num">
                  {brands.length}
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:px-4">
                <p className="text-xs text-slate-500">{t('settings.statProducts')}</p>
                <p className="mt-0.5 text-xl font-bold text-slate-900 font-mono-num">
                  {products.length}
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:px-4">
                <p className="text-xs text-slate-500">{t('settings.statCities')}</p>
                <p className="mt-0.5 text-xl font-bold text-slate-900 font-mono-num">
                  {cities.length}
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:px-4">
                <p className="text-xs text-slate-500">{t('settings.statReps')}</p>
                <p className="mt-0.5 text-xl font-bold text-slate-900 font-mono-num">
                  {representatives.length}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
