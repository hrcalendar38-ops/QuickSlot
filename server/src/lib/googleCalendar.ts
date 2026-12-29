import { google, calendar_v3 } from "googleapis";
import { prisma } from "./prisma";
import { decryptToken, encryptToken } from "./crypto";
import { formatInTimeZone } from "date-fns-tz";

const SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/userinfo.email",
];

export function isGoogleConfigured(): boolean {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  return Boolean(
    clientId &&
      clientSecret &&
      !clientId.includes("your-google-client-id") &&
      !clientSecret.includes("your-google-client-secret")
  );
}

export function getGoogleOAuthClient() {
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI ||
    "http://localhost:5000/api/google/callback";

  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri
  );
}

export function generateGoogleAuthUrl(state: string): string {
  const oauth2Client = getGoogleOAuthClient();
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
    state,
    include_granted_scopes: true,
  });
}

export async function exchangeCodeForTokens(ownerId: string, code: string) {
  const oauth2Client = getGoogleOAuthClient();
  const { tokens } = await oauth2Client.getToken(code);

  if (!tokens.access_token) {
    throw new Error("Google did not return an access token");
  }

  oauth2Client.setCredentials(tokens);
  const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
  const userInfo = await oauth2.userinfo.get();
  const googleEmail = userInfo.data.email;

  if (!googleEmail) {
    throw new Error("Unable to retrieve Google account email");
  }

  const existing = await prisma.googleCalendarConnection.findUnique({
    where: { ownerId },
  });

  const refreshTokenEncrypted = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : existing?.encryptedRefreshToken;

  if (!refreshTokenEncrypted) {
    throw new Error(
      "Google did not return a refresh token. Revoke access in Google Account and reconnect."
    );
  }

  const tokenExpiry = tokens.expiry_date
    ? new Date(tokens.expiry_date)
    : new Date(Date.now() + 3500 * 1000);

  return prisma.googleCalendarConnection.upsert({
    where: { ownerId },
    create: {
      ownerId,
      googleEmail,
      encryptedAccessToken: encryptToken(tokens.access_token),
      encryptedRefreshToken: refreshTokenEncrypted,
      tokenExpiry,
      calendarId: "primary",
      isConnected: true,
    },
    update: {
      googleEmail,
      encryptedAccessToken: encryptToken(tokens.access_token),
      encryptedRefreshToken: refreshTokenEncrypted,
      tokenExpiry,
      isConnected: true,
      connectedAt: new Date(),
    },
  });
}

const authorizedClientCache = new Map<
  string,
  { calendar: calendar_v3.Calendar; calendarId: string; expiresAt: number }
>();

export function invalidateGoogleClientCache(ownerId?: string) {
  if (!ownerId) {
    authorizedClientCache.clear();
    return;
  }
  authorizedClientCache.delete(ownerId);
}

async function getAuthorizedCalendar(ownerId: string): Promise<{
  calendar: calendar_v3.Calendar;
  calendarId: string;
} | null> {
  const cached = authorizedClientCache.get(ownerId);
  if (cached && cached.expiresAt > Date.now() + 5 * 60 * 1000) {
    return { calendar: cached.calendar, calendarId: cached.calendarId };
  }

  const conn = await prisma.googleCalendarConnection.findUnique({
    where: { ownerId },
  });
  if (!conn || !conn.isConnected) {
    authorizedClientCache.delete(ownerId);
    return null;
  }

  if (!isGoogleConfigured()) {
    throw new Error("Google OAuth credentials are not configured on server");
  }

  const oauth2Client = getGoogleOAuthClient();
  oauth2Client.setCredentials({
    access_token: decryptToken(conn.encryptedAccessToken),
    refresh_token: decryptToken(conn.encryptedRefreshToken),
    expiry_date: conn.tokenExpiry.getTime(),
  });

  // Proactively refresh if expiring within 5 minutes
  if (conn.tokenExpiry.getTime() <= Date.now() + 5 * 60 * 1000) {
    try {
      const { credentials } = await oauth2Client.refreshAccessToken();
      if (credentials.access_token) {
        await prisma.googleCalendarConnection.update({
          where: { id: conn.id },
          data: {
            encryptedAccessToken: encryptToken(credentials.access_token),
            ...(credentials.refresh_token
              ? { encryptedRefreshToken: encryptToken(credentials.refresh_token) }
              : {}),
            tokenExpiry: credentials.expiry_date
              ? new Date(credentials.expiry_date)
              : new Date(Date.now() + 3500 * 1000),
          },
        });
        oauth2Client.setCredentials(credentials);
      }
    } catch (err) {
      console.error("[Google OAuth] Refresh failed:", err);
      await prisma.googleCalendarConnection.update({
        where: { id: conn.id },
        data: { isConnected: false },
      });
      authorizedClientCache.delete(ownerId);
      throw new Error(
        "Google Calendar token expired. Owner must reconnect Google Calendar."
      );
    }
  }

  const calendar = google.calendar({ version: "v3", auth: oauth2Client });
  const calendarId = conn.calendarId || "primary";
  const expiryMs = oauth2Client.credentials.expiry_date || conn.tokenExpiry.getTime();
  authorizedClientCache.set(ownerId, {
    calendar,
    calendarId,
    expiresAt: expiryMs,
  });

  return { calendar, calendarId };
}

export interface BusyPeriod {
  start: Date;
  end: Date;
}

export async function getGoogleBusyIntervals(
  ownerId: string,
  timeMin: Date,
  timeMax: Date
): Promise<{ connected: boolean; busy: BusyPeriod[] }> {
  const client = await getAuthorizedCalendar(ownerId);
  if (!client) {
    return { connected: false, busy: [] };
  }

  const res = await client.calendar.freebusy.query({
    requestBody: {
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      items: [{ id: client.calendarId }],
    },
  });

  const rawBusy = res.data.calendars?.[client.calendarId]?.busy || [];
  const busy = rawBusy
    .filter((b) => b.start && b.end)
    .map((b) => ({ start: new Date(b.start!), end: new Date(b.end!) }));

  return { connected: true, busy };
}

export async function isSlotFreeOnGoogleCalendar(
  ownerId: string,
  startTime: Date,
  endTime: Date
): Promise<{ connected: boolean; isFree: boolean }> {
  const { connected, busy } = await getGoogleBusyIntervals(
    ownerId,
    startTime,
    endTime
  );
  if (!connected) return { connected: false, isFree: true };

  const overlaps = busy.some(
    (b) => b.start.getTime() < endTime.getTime() && b.end.getTime() > startTime.getTime()
  );
  return { connected: true, isFree: !overlaps };
}

export async function createGoogleCalendarEvent(input: {
  ownerId: string;
  bookingCode: string;
  startTime: Date;
  endTime: Date;
  timezone: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone: string;
  companyName?: string | null;
  round?: string | null;
  message?: string | null;
}): Promise<string | null> {
  const client = await getAuthorizedCalendar(input.ownerId);
  if (!client) return null;

  const descriptionLines = [
    `Booking ID: ${input.bookingCode}`,
    ``,
    `Candidate Details:`,
    `- Name: ${input.candidateName}`,
    `- Email: ${input.candidateEmail}`,
    `- Phone: ${input.candidatePhone}`,
    input.companyName ? `- Company Name: ${input.companyName}` : null,
    input.round ? `- Interview Round: ${input.round}` : null,
    input.message ? `- Message: ${input.message}` : null,
  ].filter(Boolean);

  // IMPORTANT: No Google Meet / Zoom / video conferencing links
  const res = await client.calendar.events.insert({
    calendarId: client.calendarId,
    sendUpdates: "all",
    requestBody: {
      summary: `Interview - ${input.candidateName}`,
      description: descriptionLines.join("\n"),
      start: {
        dateTime: input.startTime.toISOString(),
        timeZone: input.timezone,
      },
      end: {
        dateTime: input.endTime.toISOString(),
        timeZone: input.timezone,
      },
      attendees: [
        { email: input.candidateEmail, displayName: input.candidateName },
      ],
      reminders: {
        useDefault: false,
        overrides: [
          { method: "email", minutes: 60 },
          { method: "popup", minutes: 15 },
        ],
      },
    },
  });

  if (!res.data.id) {
    throw new Error("Google Calendar API did not return an event ID");
  }
  return res.data.id;
}

export async function deleteGoogleCalendarEvent(
  ownerId: string,
  googleEventId: string
) {
  const client = await getAuthorizedCalendar(ownerId);
  if (!client) return;

  try {
    await client.calendar.events.delete({
      calendarId: client.calendarId,
      eventId: googleEventId,
      sendUpdates: "all",
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code !== 404 && code !== 410) {
      throw err;
    }
  }
}

export async function updateGoogleCalendarEvent(
  ownerId: string,
  googleEventId: string,
  updates: { startTime: Date; endTime: Date; timezone: string }
) {
  const client = await getAuthorizedCalendar(ownerId);
  if (!client) return;

  await client.calendar.events.patch({
    calendarId: client.calendarId,
    eventId: googleEventId,
    sendUpdates: "all",
    requestBody: {
      start: {
        dateTime: updates.startTime.toISOString(),
        timeZone: updates.timezone,
      },
      end: {
        dateTime: updates.endTime.toISOString(),
        timeZone: updates.timezone,
      },
    },
  });
}

export async function syncGoogleCalendarBookings(ownerId: string) {
  const client = await getAuthorizedCalendar(ownerId);
  if (!client) {
    return { connected: false, updated: 0, cancelled: 0 };
  }

  const upcomingBookings = await prisma.booking.findMany({
    where: {
      ownerId,
      status: "CONFIRMED",
      googleEventId: { not: null },
      startTime: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
  });

  let updated = 0;
  let cancelled = 0;

  for (const b of upcomingBookings) {
    if (!b.googleEventId) continue;
    try {
      const res = await client.calendar.events.get({
        calendarId: client.calendarId,
        eventId: b.googleEventId,
      });

      if (res.data.status === "cancelled") {
        await prisma.booking.update({
          where: { id: b.id },
          data: { status: "CANCELLED", activeSlotKey: null },
        });
        cancelled += 1;
        continue;
      }

      const startStr = res.data.start?.dateTime;
      const endStr = res.data.end?.dateTime;
      if (startStr && endStr) {
        const gStart = new Date(startStr);
        const gEnd = new Date(endStr);
        if (
          gStart.getTime() !== b.startTime.getTime() ||
          gEnd.getTime() !== b.endTime.getTime()
        ) {
          const newDate = formatInTimeZone(gStart, b.timezone, "yyyy-MM-dd");
          await prisma.booking.update({
            where: { id: b.id },
            data: {
              startTime: gStart,
              endTime: gEnd,
              bookingDate: newDate,
              activeSlotKey: `${ownerId}_${gStart.toISOString()}`,
            },
          });
          updated += 1;
        }
      }
    } catch (err: unknown) {
      const code = (err as { code?: number })?.code;
      if (code === 404 || code === 410) {
        await prisma.booking.update({
          where: { id: b.id },
          data: { status: "CANCELLED", activeSlotKey: null },
        });
        cancelled += 1;
      }
    }
  }

  return { connected: true, updated, cancelled };
}
