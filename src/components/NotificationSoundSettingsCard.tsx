import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bell, BellOff, BellRing, Play, Save, Send, Smartphone, Trash2, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import {
  disableBackgroundPush,
  enableBackgroundPush,
  getBackgroundPushStatus,
  sendTestBackgroundPush,
  syncExistingBackgroundPush,
  type BackgroundPushStatusInfo,
} from '../lib/backgroundPush';
import {
  getNotificationSoundOptions,
  playNotificationSound,
  requestSystemNotificationPermission,
  showSystemNotification,
} from '../lib/utils';
import type { NotificationSoundId } from '../types/domain';

export function NotificationSoundSettingsCard() {
  const { user, notificationPrefs, saveNotificationPrefs, resetNotificationPrefs } = useAuth();
  const { language, t } = useLanguage();
  const { showToast } = useToast();

  const soundOptions = getNotificationSoundOptions(language);

  const [soundId, setSoundId] = useState<NotificationSoundId>(notificationPrefs.soundId);
  const [volume, setVolume] = useState<number>(notificationPrefs.volume);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [pushStatus, setPushStatus] = useState<BackgroundPushStatusInfo>({
    state: 'inactive',
    subscribedDevices: 0,
    vapidPersistent: false,
  });
  const [pushBusy, setPushBusy] = useState(false);
  const [testingPush, setTestingPush] = useState(false);

  const refreshPushStatus = useCallback(async () => {
    if (!user) return;
    const status = await getBackgroundPushStatus(user);
    setPushStatus(status);
  }, [user]);

  useEffect(() => {
    setSoundId(notificationPrefs.soundId);
    setVolume(notificationPrefs.volume);
  }, [notificationPrefs.soundId, notificationPrefs.volume]);

  useEffect(() => {
    void refreshPushStatus();
  }, [refreshPushStatus]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const syncPermission = () => {
      setNotifPermission(Notification.permission);
      void refreshPushStatus();
    };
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
  }, [refreshPushStatus]);

  const handleSelectSound = (nextSound: NotificationSoundId) => {
    setSoundId(nextSound);
    if (nextSound !== 'silent') {
      playNotificationSound(nextSound, volume > 0 ? volume : 100);
    }
  };

  const handleTestSound = () => {
    if (soundId === 'silent' || volume <= 0) {
      showToast({
        type: 'info',
        title: t('soundCard.silentToastTitle'),
        description: t('soundCard.silentToastDesc'),
      });
      return;
    }
    playNotificationSound(soundId, volume);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveNotificationPrefs(soundId, volume);
      if (user && Notification.permission === 'granted') {
        void syncExistingBackgroundPush({
          user,
          language,
          silent: soundId === 'silent' || volume <= 0,
        });
      }
      showToast({
        type: 'success',
        title: t('soundCard.savedTitle'),
        description: t('soundCard.savedDesc', { volume }),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetPrefs = async () => {
    setResetting(true);
    try {
      await resetNotificationPrefs();
      setConfirmReset(false);
      showToast({
        type: 'success',
        title: t('soundCard.resetTitle'),
        description: t('soundCard.resetDesc'),
      });
    } finally {
      setResetting(false);
    }
  };

  const handleEnableBackgroundPush = async () => {
    if (!user) return;
    setPushBusy(true);
    try {
      const res = await enableBackgroundPush({
        user,
        language,
        silent: soundId === 'silent' || volume <= 0,
      });
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setNotifPermission(Notification.permission);
      }
      await refreshPushStatus();

      if (res.ok) {
        showToast({
          type: 'success',
          title: t('push.enabledToastTitle'),
          description: t('push.enabledToastDesc'),
        });
        void sendTestBackgroundPush({
          user,
          language,
          silent: soundId === 'silent' || volume <= 0,
        });
      } else if (res.state === 'denied') {
        showToast({
          type: 'info',
          title: t('soundCard.screenBlockedTitle'),
          description: t('soundCard.screenBlockedDesc'),
        });
      } else if (res.state === 'ios_needs_install') {
        showToast({
          type: 'info',
          title: t('push.sectionTitle'),
          description: t('push.statusIosInstall'),
        });
      } else {
        showToast({
          type: 'error',
          title: t('push.testFailedTitle'),
          description: t('push.statusUnsupported'),
        });
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisableBackgroundPush = async () => {
    if (!user) return;
    setPushBusy(true);
    try {
      await disableBackgroundPush(user);
      await refreshPushStatus();
      showToast({
        type: 'info',
        title: t('push.disabledToastTitle'),
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendServerPushTest = async () => {
    if (!user) return;
    setTestingPush(true);
    try {
      if (pushStatus.state !== 'active') {
        const subRes = await enableBackgroundPush({
          user,
          language,
          silent: soundId === 'silent' || volume <= 0,
        });
        await refreshPushStatus();
        if (!subRes.ok) {
          showToast({
            type: 'info',
            title: t('push.testFailedTitle'),
            description:
              subRes.state === 'ios_needs_install'
                ? t('push.statusIosInstall')
                : t('push.testFailedDesc'),
          });
          return;
        }
      }

      const sent = await sendTestBackgroundPush({
        user,
        language,
        silent: soundId === 'silent' || volume <= 0,
      });
      if (sent) {
        showToast({
          type: 'success',
          title: t('push.testSentTitle'),
          description: t('push.testSentDesc'),
        });
      } else {
        showToast({
          type: 'error',
          title: t('push.testFailedTitle'),
          description: t('push.testFailedDesc'),
        });
      }
    } finally {
      setTestingPush(false);
    }
  };

  const handleEnableBrowserNotifications = async () => {
    if (user) {
      await handleEnableBackgroundPush();
      return;
    }
    const res = await requestSystemNotificationPermission();
    setNotifPermission(res);
    if (res === 'granted') {
      showToast({
        type: 'success',
        title: t('soundCard.screenEnabledTitle'),
      });
      await showSystemNotification(
        t('app.name'),
        t('soundCard.screenEnabledBody'),
        'test-activation',
        { silent: soundId === 'silent' || volume <= 0, lang: language }
      );
    } else if (res === 'denied') {
      showToast({
        type: 'info',
        title: t('soundCard.screenBlockedTitle'),
        description: t('soundCard.screenBlockedDesc'),
      });
    }
  };

  const handleTestMobileNotification = async () => {
    let perm = notifPermission;
    if (perm === 'default') {
      perm = await requestSystemNotificationPermission();
      setNotifPermission(perm);
    }
    if (perm !== 'granted') {
      showToast({
        type: 'info',
        title: t('soundCard.permissionRequiredTitle'),
        description: t('soundCard.permissionRequiredDesc'),
      });
      return;
    }
    if (soundId !== 'silent' && volume > 0) {
      playNotificationSound(soundId, volume);
    }
    const sent = await showSystemNotification(
      t('soundCard.testNotifTitle'),
      t('soundCard.testNotifBody'),
      `test-${Date.now()}`,
      { silent: soundId === 'silent' || volume <= 0, lang: language }
    );
    if (sent) {
      showToast({
        type: 'success',
        title: t('soundCard.testSentTitle'),
      });
    }
  };

  const isMuted = soundId === 'silent' || volume <= 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-slate-100 p-2.5 text-slate-700 border border-slate-200">
            <Volume2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('soundCard.title')}</h2>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">{t('soundCard.desc')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {notifPermission === 'default' && (
            <button
              type="button"
              onClick={() => void handleEnableBrowserNotifications()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5" />
              <span>{t('soundCard.enableScreen')}</span>
            </button>
          )}
          {notifPermission === 'granted' && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <Bell className="h-3.5 w-3.5" />
              <span>{t('soundCard.screenActive')}</span>
            </span>
          )}
          {notifPermission === 'denied' && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700">
              <span>{t('soundCard.screenBlocked')}</span>
            </span>
          )}
        </div>
      </div>

      {/* Closed-App Background Web Push Panel */}
      <div
        className={`mb-6 rounded-xl border p-4 space-y-3 ${
          pushStatus.state === 'active'
            ? 'border-emerald-200 bg-emerald-50/50'
            : pushStatus.state === 'denied' || pushStatus.state === 'ios_needs_install'
              ? 'border-amber-200 bg-amber-50/50'
              : 'border-teal-200 bg-teal-50/40'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className={`rounded-lg p-2 shrink-0 border ${
                pushStatus.state === 'active'
                  ? 'border-emerald-200 bg-white text-emerald-700'
                  : 'border-teal-200 bg-white text-teal-700'
              }`}
            >
              <BellRing className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900">{t('push.sectionTitle')}</h3>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">{t('push.sectionDesc')}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <span
                  className={`font-bold ${
                    pushStatus.state === 'active'
                      ? 'text-emerald-800'
                      : pushStatus.state === 'denied'
                        ? 'text-rose-700'
                        : 'text-amber-800'
                  }`}
                >
                  {pushStatus.state === 'active'
                    ? t('push.statusActive')
                    : pushStatus.state === 'denied'
                      ? t('push.statusDenied')
                      : pushStatus.state === 'ios_needs_install'
                        ? t('push.statusIosInstall')
                        : pushStatus.state === 'unsupported'
                          ? t('push.statusUnsupported')
                          : t('push.statusInactive')}
                </span>
                {typeof pushStatus.totalActiveDevices === 'number' && (
                  <span className="inline-flex items-center gap-1 text-slate-600 font-mono-num">
                    <Smartphone className="h-3.5 w-3.5 text-slate-500" />
                    <span>{t('push.devicesCount', { count: pushStatus.totalActiveDevices })}</span>
                  </span>
                )}
                {pushStatus.scheduleTimezone && (
                  <span className="text-slate-500 font-mono-num" dir="ltr">
                    {t('push.timezoneNote', { tz: pushStatus.scheduleTimezone })}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {pushStatus.state !== 'active' ? (
              <button
                type="button"
                disabled={pushBusy || pushStatus.state === 'unsupported'}
                onClick={() => void handleEnableBackgroundPush()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <BellRing className="h-3.5 w-3.5" />
                <span>{pushBusy ? t('push.enablingBtn') : t('push.enableBtn')}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={testingPush}
                  onClick={() => void handleSendServerPushTest()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{testingPush ? t('push.testingBtn') : t('push.testBtn')}</span>
                </button>
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleDisableBackgroundPush()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <BellOff className="h-3.5 w-3.5" />
                  <span>{t('push.disableBtn')}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        <div>
          <span className="block text-xs font-semibold text-slate-700 mb-2.5">
            {t('soundCard.selectLabel')}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {soundOptions.map((opt) => {
              const selected = soundId === opt.id;
              return (
                <div
                  key={opt.id}
                  onClick={() => handleSelectSound(opt.id)}
                  className={`rounded-lg border p-3 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    selected
                      ? 'border-teal-600 bg-teal-50/50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                    <input
                      type="radio"
                      name="notification-sound"
                      value={opt.id}
                      checked={selected}
                      onChange={() => handleSelectSound(opt.id)}
                      className="mt-1 h-4 w-4 text-teal-600 border-slate-300 focus:ring-teal-600 cursor-pointer shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="block text-xs font-bold text-slate-900 truncate">
                        {opt.label}
                      </span>
                      <span className="block text-[11px] text-slate-500 truncate mt-0.5">
                        {opt.description}
                      </span>
                    </div>
                  </label>

                  {opt.id !== 'silent' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSoundId(opt.id);
                        playNotificationSound(opt.id, volume > 0 ? volume : 100);
                      }}
                      title={t('soundCard.listenTitle')}
                      aria-label={t('soundCard.listenAria', { label: opt.label })}
                      className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                    >
                      <Play className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="notif-volume-range"
              className="text-xs font-semibold text-slate-700 flex items-center gap-2"
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4 text-slate-400" />
              ) : (
                <Volume2 className="h-4 w-4 text-teal-700" />
              )}
              <span>{t('soundCard.volumeLabel')}</span>
            </label>
            <span className="font-mono-num text-sm font-bold text-slate-900">
              {soundId === 'silent' ? t('soundCard.silentValue') : `${volume}%`}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={soundId === 'silent'}
              onClick={() => {
                const next = volume > 0 ? 0 : 100;
                setVolume(next);
                if (next > 0) playNotificationSound(soundId, next);
              }}
              className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer shrink-0"
              aria-label={volume > 0 ? t('soundCard.muteAria') : t('soundCard.unmuteAria')}
            >
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <input
              id="notif-volume-range"
              type="range"
              dir="ltr"
              min={0}
              max={100}
              step={5}
              disabled={soundId === 'silent'}
              value={soundId === 'silent' ? 0 : volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              onMouseUp={() => {
                if (soundId !== 'silent' && volume > 0) {
                  playNotificationSound(soundId, volume);
                }
              }}
              onTouchEnd={() => {
                if (soundId !== 'silent' && volume > 0) {
                  playNotificationSound(soundId, volume);
                }
              }}
              className="w-full accent-teal-700 cursor-pointer disabled:opacity-40"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {[50, 75, 90, 100].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={soundId === 'silent'}
                onClick={() => {
                  setVolume(preset);
                  if (soundId !== 'silent') {
                    playNotificationSound(soundId, preset);
                  }
                }}
                className={`rounded-md border px-2.5 py-1 text-xs font-mono-num font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                  volume === preset && soundId !== 'silent'
                    ? 'border-teal-600 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                {preset}%
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? t('soundCard.savingBtn') : t('soundCard.saveBtn')}</span>
          </button>

          <button
            type="button"
            onClick={handleTestSound}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <Play className="h-4 w-4" />
            <span>{t('soundCard.testSoundBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleTestMobileNotification()}
            className="inline-flex items-center gap-2 rounded-lg border border-teal-300 bg-teal-50 px-4 py-2.5 text-sm font-semibold text-teal-800 hover:bg-teal-100 transition-colors cursor-pointer"
          >
            <Bell className="h-4 w-4" />
            <span>{t('soundCard.testScreenBtn')}</span>
          </button>

          {confirmReset ? (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
              <span className="text-xs font-semibold text-rose-800">{t('app.confirmQuestion')}</span>
              <button
                type="button"
                disabled={resetting}
                onClick={() => void handleResetPrefs()}
                className="rounded bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
              >
                {resetting ? '...' : t('app.yesDelete')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
              >
                {t('app.no')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
              <span>{t('soundCard.resetBtn')}</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
