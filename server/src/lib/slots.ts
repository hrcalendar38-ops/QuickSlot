import { prisma } from "./prisma";
import { getGoogleBusyIntervals, BusyPeriod } from "./googleCalendar";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { addDays, addMinutes } from "date-fns";

const FREEBUSY_CACHE_TTL_MS = 20 * 1000;
const freeBusyCache = new Map<
  string,
  { expiresAt: number; connected: boolean; busy: BusyPeriod[] }
>();
const calendarSummaryCache = new Map<
  string,
  {
    expiresAt: number;
    data: { year: number; month: number; timezone: string; dates: { date: string; status: DateStatus }[] };
  }
>();

export function invalidateGoogleBusyCache(ownerId?: string) {
  if (!ownerId) {
    freeBusyCache.clear();
    calendarSummaryCache.clear();
    return;
  }
  for (const key of freeBusyCache.keys()) {
    if (key.startsWith(`${ownerId}:`)) {
      freeBusyCache.delete(key);
    }
  }
  for (const key of calendarSummaryCache.keys()) {
    if (key.startsWith(`${ownerId}:`)) {
      calendarSummaryCache.delete(key);
    }
  }
}

async function getCachedGoogleBusy(
  ownerId: string,
  timeMin: Date,
  timeMax: Date
): Promise<{ connected: boolean; busy: BusyPeriod[] }> {
  const key = `${ownerId}:${timeMin.toISOString()}:${timeMax.toISOString()}`;
  const hit = freeBusyCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return { connected: hit.connected, busy: hit.busy };
  }
  const fb = await getGoogleBusyIntervals(ownerId, timeMin, timeMax);
  freeBusyCache.set(key, {
    expiresAt: Date.now() + FREEBUSY_CACHE_TTL_MS,
    connected: fb.connected,
    busy: fb.busy,
  });
  return fb;
}

export type DateStatus = "available" | "fully_booked" | "unavailable";

export interface SlotItem {
  startTime: string;
  endTime: string;
  label: string;
  status: "available" | "booked" | "unavailable";
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return aStart < bEnd && aEnd > bStart;
}

export async function getSlotsForDate(
  ownerId: string,
  dateStr: string,
  requestedDuration?: number
) {
  const owner = await prisma.owner.findUnique({
    where: { id: ownerId },
    include: {
      settings: true,
      googleConnection: { select: { isConnected: true } },
      blockedDates: { where: { blockedDate: dateStr } },
    },
  });

  if (!owner || !owner.settings) {
    throw new Error("Interviewer settings not configured");
  }

  const settings = owner.settings;
  const duration =
    requestedDuration && requestedDuration >= 10 && requestedDuration <= 180
      ? requestedDuration
      : settings.interviewDuration;
  const timezone = "Asia/Kolkata";
  const todayStr = formatInTimeZone(new Date(), timezone, "yyyy-MM-dd");
  const maxDateStr = formatInTimeZone(
    addDays(new Date(), settings.bookingWindowDays),
    timezone,
    "yyyy-MM-dd"
  );

  const hasFullDayBlock = owner.blockedDates.some(
    (b) => !b.startTime || !b.endTime
  );

  if (
    dateStr < todayStr ||
    dateStr > maxDateStr ||
    hasFullDayBlock
  ) {
    return {
      date: dateStr,
      timezone,
      durationMinutes: duration,
      googleConnected: Boolean(owner.googleConnection?.isConnected),
      slots: [] as SlotItem[],
      maxReached: false,
    };
  }

  const blockedTimeIntervals = owner.blockedDates
    .filter((b) => b.startTime && b.endTime)
    .map((b) => ({
      start: fromZonedTime(`${dateStr}T${b.startTime}:00`, timezone).getTime(),
      end: fromZonedTime(`${dateStr}T${b.endTime}:00`, timezone).getTime(),
    }));

  const localStartUtc = fromZonedTime(`${dateStr}T00:00:00`, timezone);
  const localEndUtc = fromZonedTime(`${dateStr}T23:59:59.999`, timezone);
  const dayOfWeek = Number(formatInTimeZone(localStartUtc, timezone, "i")) % 7;

  const windowStart = settings.startTime;
  const windowEnd = settings.endTime;

  if (!settings.workingDays.includes(dayOfWeek)) {
    return {
      date: dateStr,
      timezone,
      durationMinutes: duration,
      googleConnected: Boolean(owner.googleConnection?.isConnected),
      slots: [] as SlotItem[],
      maxReached: false,
    };
  }

  const activeBookings = await prisma.booking.findMany({
    where: {
      ownerId,
      status: { in: ["PENDING", "CONFIRMED"] },
      startTime: { lt: localEndUtc },
      endTime: { gt: localStartUtc },
    },
    select: { startTime: true, endTime: true },
  });

  const maxReached = false;

  let googleBusy: BusyPeriod[] = [];
  let googleConnected = false;

  if (owner.googleConnection?.isConnected) {
    try {
      const fb = await getCachedGoogleBusy(ownerId, localStartUtc, localEndUtc);
      googleConnected = fb.connected;
      googleBusy = fb.busy;
    } catch (err) {
      console.error("[Slots FreeBusy Error]:", err);
    }
  }

  const startMins = toMinutes(windowStart);
  const endMins = toMinutes(windowEnd);
  const step = duration + settings.bufferMinutes;
  const bufferMs = settings.bufferMinutes * 60 * 1000;
  const minLeadMs = Date.now() + 15 * 60 * 1000;

  const slots: SlotItem[] = [];

  for (let c = startMins; c + duration <= endMins; c += step) {
    const hh = Math.floor(c / 60)
      .toString()
      .padStart(2, "0");
    const mm = (c % 60).toString().padStart(2, "0");

    const slotStart = fromZonedTime(`${dateStr}T${hh}:${mm}:00`, timezone);
    const slotEnd = addMinutes(slotStart, duration);
    const sMs = slotStart.getTime();
    const eMs = slotEnd.getTime();

    const label = `${formatInTimeZone(slotStart, timezone, "h:mm a")} - ${formatInTimeZone(
      slotEnd,
      timezone,
      "h:mm a"
    )}`;

    const isBlockedByTime = blockedTimeIntervals.some((b) =>
      overlaps(sMs, eMs, b.start, b.end)
    );

    if (sMs < minLeadMs || isBlockedByTime) {
      slots.push({
        startTime: slotStart.toISOString(),
        endTime: slotEnd.toISOString(),
        label,
        status: "unavailable",
      });
      continue;
    }

    const isBookedInDb = activeBookings.some((b) =>
      overlaps(sMs, eMs, b.startTime.getTime() - bufferMs, b.endTime.getTime() + bufferMs)
    );
    const isBusyInGoogle = googleBusy.some((b) =>
      overlaps(sMs, eMs, b.start.getTime(), b.end.getTime())
    );

    let status: SlotItem["status"] = "available";
    if (maxReached || isBookedInDb || isBusyInGoogle) {
      status = "booked";
    }

    slots.push({
      startTime: slotStart.toISOString(),
      endTime: slotEnd.toISOString(),
      label,
      status,
    });
  }

  return {
    date: dateStr,
    timezone,
    durationMinutes: duration,
    googleConnected,
    slots,
    maxReached,
  };
}

export async function getMonthCalendarSummary(
  ownerId: string,
  year: number,
  month: number, // 1-12
  requestedDuration?: number
) {
  const cacheKey = `${ownerId}:${year}:${month}:${requestedDuration || "default"}`;
  const cached = calendarSummaryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const timezone = "Asia/Kolkata";
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthPrefix = `${year}-${String(month).padStart(2, "0")}`;
  const monthStartUtc = fromZonedTime(`${monthPrefix}-01T00:00:00`, timezone);
  const monthEndUtc = fromZonedTime(
    `${monthPrefix}-${String(daysInMonth).padStart(2, "0")}T23:59:59.999`,
    timezone
  );

  const [owner, bookings] = await Promise.all([
    prisma.owner.findUnique({
      where: { id: ownerId },
      include: {
        settings: true,
        googleConnection: { select: { isConnected: true } },
        blockedDates: true,
      },
    }),
    prisma.booking.findMany({
      where: {
        ownerId,
        status: { in: ["PENDING", "CONFIRMED"] },
        startTime: { lt: monthEndUtc },
        endTime: { gt: monthStartUtc },
      },
      select: { startTime: true, endTime: true },
    }),
  ]);

  if (!owner || !owner.settings) {
    throw new Error("Interviewer settings not configured");
  }

  const settings = owner.settings;
  const effectiveDuration =
    requestedDuration && requestedDuration >= 10 && requestedDuration <= 180
      ? requestedDuration
      : settings.interviewDuration;
  const todayStr = formatInTimeZone(new Date(), timezone, "yyyy-MM-dd");
  const maxDateStr = formatInTimeZone(
    addDays(new Date(), settings.bookingWindowDays),
    timezone,
    "yyyy-MM-dd"
  );

  let googleBusy: BusyPeriod[] = [];
  if (owner.googleConnection?.isConnected) {
    try {
      const fb = await getCachedGoogleBusy(ownerId, monthStartUtc, monthEndUtc);
      googleBusy = fb.busy;
    } catch (err) {
      console.error("[Month Calendar FreeBusy Error]:", err);
    }
  }

  const blockedByDate = new Map<
    string,
    Array<{ startTime: string | null; endTime: string | null }>
  >();
  for (const b of owner.blockedDates) {
    const list = blockedByDate.get(b.blockedDate) || [];
    list.push({ startTime: b.startTime, endTime: b.endTime });
    blockedByDate.set(b.blockedDate, list);
  }
  const bufferMs = settings.bufferMinutes * 60 * 1000;
  const step = effectiveDuration + settings.bufferMinutes;
  const minLeadMs = Date.now() + 15 * 60 * 1000;

  const dates: { date: string; status: DateStatus }[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${monthPrefix}-${String(day).padStart(2, "0")}`;
    const dayBlocks = blockedByDate.get(dateStr) || [];
    const hasFullDayBlock = dayBlocks.some((b) => !b.startTime || !b.endTime);

    if (dateStr < todayStr || dateStr > maxDateStr || hasFullDayBlock) {
      dates.push({ date: dateStr, status: "unavailable" });
      continue;
    }

    const blockedTimeIntervals = dayBlocks
      .filter((b) => b.startTime && b.endTime)
      .map((b) => ({
        start: fromZonedTime(`${dateStr}T${b.startTime}:00`, timezone).getTime(),
        end: fromZonedTime(`${dateStr}T${b.endTime}:00`, timezone).getTime(),
      }));

    const utcMid = fromZonedTime(`${dateStr}T00:00:00`, timezone);
    const dow = Number(formatInTimeZone(utcMid, timezone, "i")) % 7;

    if (!settings.workingDays.includes(dow)) {
      dates.push({ date: dateStr, status: "unavailable" });
      continue;
    }

    const startMins = toMinutes(settings.startTime);
    const endMins = toMinutes(settings.endTime);

    let hasAnySlot = false;
    let hasOpenSlot = false;

    for (let c = startMins; c + effectiveDuration <= endMins; c += step) {
      const hh = Math.floor(c / 60).toString().padStart(2, "0");
      const mm = (c % 60).toString().padStart(2, "0");
      const slotStart = fromZonedTime(`${dateStr}T${hh}:${mm}:00`, timezone);
      const slotEnd = addMinutes(slotStart, effectiveDuration);
      const sMs = slotStart.getTime();
      const eMs = slotEnd.getTime();

      if (sMs < minLeadMs) continue;
      if (blockedTimeIntervals.some((b) => overlaps(sMs, eMs, b.start, b.end))) {
        continue;
      }

      hasAnySlot = true;
      const busyInDb = bookings.some((b) =>
        overlaps(sMs, eMs, b.startTime.getTime() - bufferMs, b.endTime.getTime() + bufferMs)
      );
      const busyInGoogle = googleBusy.some((b) =>
        overlaps(sMs, eMs, b.start.getTime(), b.end.getTime())
      );

      if (!busyInDb && !busyInGoogle) {
        hasOpenSlot = true;
        break;
      }
    }

    if (hasOpenSlot) {
      dates.push({ date: dateStr, status: "available" });
    } else if (hasAnySlot) {
      dates.push({ date: dateStr, status: "fully_booked" });
    } else {
      dates.push({ date: dateStr, status: "unavailable" });
    }
  }

  const result = { year, month, timezone, dates };
  calendarSummaryCache.set(cacheKey, {
    expiresAt: Date.now() + FREEBUSY_CACHE_TTL_MS,
    data: result,
  });
  return result;
}
