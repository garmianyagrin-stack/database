import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  evaluateOrderSchedule,
  getMilestoneTimeLabel,
  resolveOrderScheduleConfig,
  type OrderScheduleConfig,
  type OrderScheduleEvaluation,
  type OrderScheduleMilestone,
} from '../lib/orderSchedule';
import { playNotificationSound, showSystemNotification } from '../lib/utils';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { GlobalSettings } from '../types/domain';

export interface ScheduleAlertRecord {
  id: string;
  milestone: OrderScheduleMilestone;
  timeLabel: string;
  openTime: string;
  closeTime: string;
  read: boolean;
}

const STORAGE_PREFIX = 'shahriyar_sched_alert_';

export function useOrderScheduleAlerts(
  settings: GlobalSettings | null,
  active: boolean
): {
  scheduleConfig: OrderScheduleConfig;
  scheduleEval: OrderScheduleEvaluation;
  scheduleAlerts: ScheduleAlertRecord[];
  unreadScheduleCount: number;
  markScheduleAlertRead: (id: string) => void;
  markAllScheduleAlertsRead: () => void;
  getScheduleAlertCopy: (
    milestone: OrderScheduleMilestone,
    openTime?: string,
    closeTime?: string
  ) => { title: string; message: string; toastType: 'info' | 'error' };
  getScheduleBannerText: () => string;
} {
  const { notificationPrefs } = useAuth();
  const { language, t } = useLanguage();
  const { showToast } = useToast();

  const scheduleConfig = useMemo(() => resolveOrderScheduleConfig(settings), [settings]);
  const [scheduleEval, setScheduleEval] = useState<OrderScheduleEvaluation>(() =>
    evaluateOrderSchedule(new Date(), scheduleConfig)
  );
  const [scheduleAlerts, setScheduleAlerts] = useState<ScheduleAlertRecord[]>([]);

  const firedInMemoryRef = useRef<Set<string>>(new Set());
  const notificationPrefsRef = useRef(notificationPrefs);
  notificationPrefsRef.current = notificationPrefs;
  const tRef = useRef(t);
  tRef.current = t;
  const languageRef = useRef(language);
  languageRef.current = language;

  const getScheduleAlertCopy = useCallback(
    (
      milestone: OrderScheduleMilestone,
      openTime = scheduleConfig.openTime,
      closeTime = scheduleConfig.closeTime
    ): { title: string; message: string; toastType: 'info' | 'error' } => {
      const translate = tRef.current;
      switch (milestone) {
        case 'pre_open_30':
          return {
            title: translate('schedule.alert.preOpen30Title', { openTime }),
            message: translate('schedule.alert.preOpen30Msg', { openTime, closeTime }),
            toastType: 'info',
          };
        case 'open_now':
          return {
            title: translate('schedule.alert.openNowTitle', { openTime }),
            message: translate('schedule.alert.openNowMsg', { openTime, closeTime }),
            toastType: 'info',
          };
        case 'pre_close_90':
          return {
            title: translate('schedule.alert.preClose90Title', { closeTime }),
            message: translate('schedule.alert.preClose90Msg', { closeTime }),
            toastType: 'info',
          };
        case 'pre_close_15':
          return {
            title: translate('schedule.alert.preClose15Title', { closeTime }),
            message: translate('schedule.alert.preClose15Msg', { closeTime }),
            toastType: 'error',
          };
        case 'closed_now':
          return {
            title: translate('schedule.alert.closedNowTitle', { closeTime }),
            message: translate('schedule.alert.closedNowMsg', { openTime, closeTime }),
            toastType: 'error',
          };
      }
    },
    [scheduleConfig.openTime, scheduleConfig.closeTime]
  );

  const getScheduleBannerText = useCallback((): string => {
    const { openTime, closeTime } = scheduleConfig;
    switch (scheduleEval.phase) {
      case 'disabled':
        return t('schedule.banner.disabled');
      case 'before_open':
        return t('schedule.banner.beforeOpen', { openTime, closeTime });
      case 'pre_open_30':
        return t('schedule.banner.preOpen30', {
          openTime,
          mins: scheduleEval.minutesUntilOpen ?? 30,
        });
      case 'open':
        return t('schedule.banner.open', { openTime, closeTime });
      case 'pre_close_90':
        return t('schedule.banner.preClose90', {
          closeTime,
          mins: scheduleEval.minutesUntilClose ?? 90,
        });
      case 'pre_close_15':
        return t('schedule.banner.preClose15', {
          closeTime,
          mins: scheduleEval.minutesUntilClose ?? 15,
        });
      case 'closed':
        return t('schedule.banner.closed', { openTime, closeTime });
    }
  }, [scheduleConfig, scheduleEval, t]);

  useEffect(() => {
    if (!active) return;

    const runCheck = () => {
      const nextEval = evaluateOrderSchedule(new Date(), scheduleConfig);
      setScheduleEval(nextEval);

      if (!scheduleConfig.enabled || !nextEval.activeAlert) return;

      const milestone = nextEval.activeAlert;
      const fireKey = `${nextEval.cycleKey}_${milestone}`;
      if (firedInMemoryRef.current.has(fireKey)) return;

      let alreadyPersisted = false;
      try {
        alreadyPersisted = localStorage.getItem(`${STORAGE_PREFIX}${fireKey}`) === '1';
      } catch {
        alreadyPersisted = false;
      }

      firedInMemoryRef.current.add(fireKey);
      const timeLabel = getMilestoneTimeLabel(milestone, scheduleConfig);

      setScheduleAlerts((prev) => {
        if (prev.some((a) => a.id === fireKey)) return prev;
        return [
          {
            id: fireKey,
            milestone,
            timeLabel,
            openTime: scheduleConfig.openTime,
            closeTime: scheduleConfig.closeTime,
            read: alreadyPersisted,
          },
          ...prev.slice(0, 14),
        ];
      });

      if (!alreadyPersisted) {
        try {
          localStorage.setItem(`${STORAGE_PREFIX}${fireKey}`, '1');
        } catch {
          // ignore storage restrictions
        }

        const copy = getScheduleAlertCopy(
          milestone,
          scheduleConfig.openTime,
          scheduleConfig.closeTime
        );
        const prefs = notificationPrefsRef.current;
        const isSilent = prefs.soundId === 'silent' || prefs.volume <= 0;

        // Fire loud & fast sound, toast, and native notification concurrently
        playNotificationSound(prefs.soundId, prefs.volume);
        showToast({
          type: copy.toastType,
          title: copy.title,
          description: copy.message,
        });
        void showSystemNotification(copy.title, copy.message, fireKey, {
          silent: isSilent,
          lang: languageRef.current,
        });
      }
    };

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; tag?: string } | null;
      if (data?.type !== 'BACKGROUND_PUSH_RECEIVED' || !data.tag) return;
      firedInMemoryRef.current.add(data.tag);
      try {
        localStorage.setItem(`${STORAGE_PREFIX}${data.tag}`, '1');
      } catch {
        // ignore
      }
      const prefs = notificationPrefsRef.current;
      if (prefs.soundId !== 'silent' && prefs.volume > 0) {
        playNotificationSound(prefs.soundId, prefs.volume);
      }
    };

    runCheck();
    const timer = setInterval(runCheck, 5_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') runCheck();
    };
    window.addEventListener('focus', runCheck);
    window.addEventListener('pageshow', runCheck);
    document.addEventListener('visibilitychange', onVisible);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', runCheck);
      window.removeEventListener('pageshow', runCheck);
      document.removeEventListener('visibilitychange', onVisible);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [active, scheduleConfig, getScheduleAlertCopy, showToast]);

  const markScheduleAlertRead = useCallback((id: string) => {
    setScheduleAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, read: true } : a)));
  }, []);

  const markAllScheduleAlertsRead = useCallback(() => {
    setScheduleAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
  }, []);

  const unreadScheduleCount = useMemo(
    () => scheduleAlerts.filter((a) => !a.read).length,
    [scheduleAlerts]
  );

  return {
    scheduleConfig,
    scheduleEval,
    scheduleAlerts,
    unreadScheduleCount,
    markScheduleAlertRead,
    markAllScheduleAlertsRead,
    getScheduleAlertCopy,
    getScheduleBannerText,
  };
}
