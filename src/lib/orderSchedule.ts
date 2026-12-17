import { BLUEPRINT_LIMITS, type GlobalSettings } from '../types/domain';
import { formatLocalDateISO } from './utils';

export const DEFAULT_ORDER_OPEN_TIME = '14:00';
export const DEFAULT_ORDER_CLOSE_TIME = '22:30';

export type OrderScheduleMilestone =
  | 'pre_open_30'
  | 'open_now'
  | 'pre_close_90'
  | 'pre_close_15'
  | 'closed_now';

export type OrderSchedulePhase =
  | 'disabled'
  | 'before_open'
  | 'pre_open_30'
  | 'open'
  | 'pre_close_90'
  | 'pre_close_15'
  | 'closed';

export type OrderScheduleBannerTone = 'slate' | 'teal' | 'emerald' | 'amber' | 'rose';

export interface OrderScheduleConfig {
  enabled: boolean;
  openTime: string;
  closeTime: string;
  openMins: number;
  closeMins: number;
  durationMins: number;
  preOpen30Time: string;
  preClose90Time: string | null;
  preClose15Time: string | null;
}

export interface OrderScheduleEvaluation {
  isOpenNow: boolean;
  phase: OrderSchedulePhase;
  activeAlert: OrderScheduleMilestone | null;
  activeAlertTime: string | null;
  bannerTone: OrderScheduleBannerTone;
  minutesUntilOpen: number | null;
  minutesUntilClose: number | null;
  cycleKey: string;
}

export function parseHHMMToMinutes(timeStr: string): number | null {
  if (!BLUEPRINT_LIMITS.TIME_HHMM_REGEX.test(timeStr)) return null;
  const [hh, mm] = timeStr.split(':').map(Number);
  return hh * 60 + mm;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function resolveOrderScheduleConfig(
  settings?: Pick<GlobalSettings, 'orderScheduleEnabled' | 'orderOpenTime' | 'orderCloseTime'> | null
): OrderScheduleConfig {
  const enabled = settings?.orderScheduleEnabled ?? true;
  const rawOpen = settings?.orderOpenTime || DEFAULT_ORDER_OPEN_TIME;
  const rawClose = settings?.orderCloseTime || DEFAULT_ORDER_CLOSE_TIME;

  const parsedOpen = parseHHMMToMinutes(rawOpen);
  const parsedClose = parseHHMMToMinutes(rawClose);

  const openMins = parsedOpen ?? parseHHMMToMinutes(DEFAULT_ORDER_OPEN_TIME)!;
  let closeMins = parsedClose ?? parseHHMMToMinutes(DEFAULT_ORDER_CLOSE_TIME)!;
  if (openMins === closeMins) {
    closeMins = (openMins + 510) % 1440;
  }

  const openTime = formatMinutesToHHMM(openMins);
  const closeTime = formatMinutesToHHMM(closeMins);
  const durationMins = ((closeMins - openMins) % 1440 + 1440) % 1440;

  return {
    enabled,
    openTime,
    closeTime,
    openMins,
    closeMins,
    durationMins,
    preOpen30Time: formatMinutesToHHMM(openMins - 30),
    preClose90Time: durationMins > 90 ? formatMinutesToHHMM(closeMins - 90) : null,
    preClose15Time: durationMins > 15 ? formatMinutesToHHMM(closeMins - 15) : null,
  };
}

export function evaluateOrderSchedule(
  now: Date,
  config: OrderScheduleConfig
): OrderScheduleEvaluation {
  const todayKey = formatLocalDateISO(now);

  if (!config.enabled) {
    return {
      isOpenNow: true,
      phase: 'disabled',
      activeAlert: null,
      activeAlertTime: null,
      bannerTone: 'slate',
      minutesUntilOpen: null,
      minutesUntilClose: null,
      cycleKey: `${todayKey}_disabled`,
    };
  }

  const nowMins = now.getHours() * 60 + now.getMinutes();
  const sinceOpen = ((nowMins - config.openMins) % 1440 + 1440) % 1440;
  const isOpenNow = sinceOpen < config.durationMins;
  const sinceClose = ((nowMins - config.closeMins) % 1440 + 1440) % 1440;
  const untilOpen = ((config.openMins - nowMins) % 1440 + 1440) % 1440;

  // Keep midnight-crossing windows bound to the cycle start date
  const crossesMidnight = config.closeMins < config.openMins;
  let cycleDate = todayKey;
  if (crossesMidnight && nowMins < config.openMins && (isOpenNow || sinceClose <= 120)) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    cycleDate = formatLocalDateISO(yesterday);
  }
  const cycleKey = `${cycleDate}_${config.openTime}_${config.closeTime}`;

  if (isOpenNow) {
    const minutesUntilClose = config.durationMins - sinceOpen;

    if (config.preClose15Time && minutesUntilClose <= 15) {
      return {
        isOpenNow: true,
        phase: 'pre_close_15',
        activeAlert: 'pre_close_15',
        activeAlertTime: config.preClose15Time,
        bannerTone: 'rose',
        minutesUntilOpen: null,
        minutesUntilClose,
        cycleKey,
      };
    }

    if (config.preClose90Time && minutesUntilClose <= 90) {
      return {
        isOpenNow: true,
        phase: 'pre_close_90',
        activeAlert: 'pre_close_90',
        activeAlertTime: config.preClose90Time,
        bannerTone: 'amber',
        minutesUntilOpen: null,
        minutesUntilClose,
        cycleKey,
      };
    }

    return {
      isOpenNow: true,
      phase: 'open',
      activeAlert: 'open_now',
      activeAlertTime: config.openTime,
      bannerTone: 'emerald',
      minutesUntilOpen: null,
      minutesUntilClose,
      cycleKey,
    };
  }

  // Closed window: check 30 minutes before opening first
  if (untilOpen > 0 && untilOpen <= 30) {
    return {
      isOpenNow: false,
      phase: 'pre_open_30',
      activeAlert: 'pre_open_30',
      activeAlertTime: config.preOpen30Time,
      bannerTone: 'teal',
      minutesUntilOpen: untilOpen,
      minutesUntilClose: null,
      cycleKey,
    };
  }

  // Recently closed (within 2 hours of close time) -> fire/display closed state
  const closedAlertWindowMins = Math.min(120, Math.max(0, 1440 - config.durationMins - 30));
  if (sinceClose <= closedAlertWindowMins) {
    return {
      isOpenNow: false,
      phase: 'closed',
      activeAlert: 'closed_now',
      activeAlertTime: config.closeTime,
      bannerTone: 'rose',
      minutesUntilOpen: untilOpen,
      minutesUntilClose: null,
      cycleKey,
    };
  }

  return {
    isOpenNow: false,
    phase: 'before_open',
    activeAlert: null,
    activeAlertTime: null,
    bannerTone: 'slate',
    minutesUntilOpen: untilOpen,
    minutesUntilClose: null,
    cycleKey,
  };
}

export function getMilestoneTimeLabel(
  milestone: OrderScheduleMilestone,
  config: OrderScheduleConfig
): string {
  switch (milestone) {
    case 'pre_open_30':
      return config.preOpen30Time;
    case 'open_now':
      return config.openTime;
    case 'pre_close_90':
      return config.preClose90Time ?? config.openTime;
    case 'pre_close_15':
      return config.preClose15Time ?? config.closeTime;
    case 'closed_now':
      return config.closeTime;
  }
}
