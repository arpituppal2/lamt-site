import type { ScheduleItem, Update, LiveChat, User, SiteConfig, TournamentMode, AudienceRole } from "../live/types";

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "";
export const CALENDAR_ICS_URL = `${API_BASE}/api/calendar/event.ics`;

const PRODUCTION_WS_BASE = "wss://lamt-site-production.up.railway.app";
export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_BASE_URL ||
  (API_BASE
    ? API_BASE.replace(/^https?:\/\//, (m) => (m === "https://" ? "wss://" : "ws://"))
    : PRODUCTION_WS_BASE);

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Read the double-submit CSRF token from the csrf_token cookie (set by the backend).
function getCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|; )csrf_token=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isStateChanging = options.method && !["GET", "HEAD", "OPTIONS"].includes(options.method.toUpperCase());
  const extraHeaders: Record<string, string> = {};
  if (isStateChanging) {
    const csrfToken = getCsrfToken();
    if (csrfToken) extraHeaders["X-CSRF-Token"] = csrfToken;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    // The schedule/settings endpoints advertise max-age=300. Without this, the browser
    // serves a stale list right after an admin saves, so edits look like they didn't apply.
    cache: options.cache ?? "no-store",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...extraHeaders, ...(options.headers || {}) },
  });
  if (!res.ok) {
    let message = "Request failed";
    try {
      const body = await res.json();
      if (body && typeof body.error === "string") message = body.error;
    } catch {}
    throw new ApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}

function formatUpdateTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

interface ServerAnnouncement {
  id: number;
  title: string | null;
  body: string;
  priority: string;
  created_at: string;
}

interface ServerScheduleItem {
  id: number;
  time: string;
  end: string;
  event: string;
  location: string;
  original_time: string | null;
  original_end: string | null;
  adjustment_reason: string | null;
  position: number | null;
}

export function serverUpdateToUpdate(item: ServerAnnouncement): Update {
  return {
    id: item.id,
    timestamp: formatUpdateTime(item.created_at),
    title: item.title || undefined,
    body: item.body,
    priority: item.priority || "normal",
  };
}

export interface LiveStateResponse {
  serverTime: string;
  siteConfig: SiteConfig;
  settings: Record<string, string>;
  schedule: ScheduleItem[];
  announcements: Update[];
}

export interface AdminTelemetry {
  pushSubscribers: number;
  studentPushSubscribers: number;
  studentPushByRole?: {
    competitor: number;
    coach: number;
    parent: number;
    all: number;
  };
  adminPushSubscribers: number;
  waitingChats: number;
  activeChats: number;
  openTickets: number;
  arrivalPlanBreakdown?: {
    total: number;
    byMethod: Record<string, number>;
    byWindow: Record<string, number>;
  };
}

export function serverScheduleToSchedule(item: ServerScheduleItem): ScheduleItem {
  return {
    id: item.id,
    time: item.time,
    end: item.end,
    event: item.event,
    location: item.location,
    originalTime: item.original_time || undefined,
    originalEnd: item.original_end || undefined,
    adjustmentReason: item.adjustment_reason || undefined,
    position: item.position ?? undefined,
  };
}

interface ServerSubscriber {
  id: number;
  email: string;
  consent_at: string;
  unsubscribed_at: string | null;
  unsubscribe_url?: string;
}

export const api = {
  subscribe: (email: string) => apiFetch<{ status: "ok" | "already" | "back" }>("/subscribe", { method: "POST", body: JSON.stringify({ email }) }),
  getSubscribers: () => apiFetch<{ subscribers: ServerSubscriber[] }>("/subscribers"),
  deleteSubscriber: (id: number) =>
    apiFetch<{ status: string }>(`/subscribers/${id}`, { method: "DELETE" }),
  unsubscribe: (token: string) =>
    apiFetch<{ status: string }>("/unsubscribe", { method: "POST", body: JSON.stringify({ token }) }),
  getSession: () => apiFetch<{ authed: boolean; user?: { id: number; name: string; role: string } }>("/session"),
  login: (password: string, name: string) =>
    apiFetch<{ ok: boolean; user: { id: number; name: string; role: string } }>("/login", {
      method: "POST",
      body: JSON.stringify({ password, name }),
    }),
  logout: () => apiFetch<{ ok: boolean }>("/logout", { method: "POST" }),

  getAnnouncements: async () => {
    const data = await apiFetch<{ announcements: ServerAnnouncement[] }>("/announcements");
    return data.announcements.map(serverUpdateToUpdate);
  },
  postAnnouncement: (title: string, body: string, notify = true) =>
    apiFetch<{ announcement: ServerAnnouncement }>("/announcements", {
      method: "POST",
      body: JSON.stringify({ title: title || undefined, body, notify }),
    }),
  deleteAnnouncement: (id: number) =>
    apiFetch<{ status: string }>(`/announcements/${id}`, { method: "DELETE" }),
  editAnnouncement: (id: number, patch: { title?: string; body?: string; notify?: boolean }) =>
    apiFetch<{ announcement: ServerAnnouncement }>(`/announcements/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  getSettings: () => apiFetch<{ settings: Record<string, string> }>("/settings"),
  updateSettings: (entries: Record<string, string>) =>
    apiFetch<{ status: string; updated: Record<string, string> }>("/settings", {
      method: "PATCH",
      body: JSON.stringify(entries),
    }),

  getUsers: () => apiFetch<{ users: User[] }>("/admin/users"),
  postUser: (name: string) =>
    apiFetch<{ user: User }>("/admin/users", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  patchUser: (id: number, patch: { role?: string; permanent?: boolean }) =>
    apiFetch<{ user: User }>(`/admin/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteUser: (id: number) =>
    apiFetch<{ status: string }>(`/admin/users/${id}`, { method: "DELETE" }),

  getSchedule: async () => {
    const data = await apiFetch<{ schedule: ServerScheduleItem[] }>("/schedule");
    return data.schedule.map(serverScheduleToSchedule);
  },
  postScheduleItem: (item: Omit<ScheduleItem, "id">) =>
    apiFetch<{ item: ServerScheduleItem }>("/schedule", {
      method: "POST",
      body: JSON.stringify({ time: item.time, end: item.end, event: item.event, location: item.location }),
    }),
  patchScheduleItem: (id: number, patch: Partial<ScheduleItem> & { adjustmentReason?: string; notify?: boolean }) =>
    apiFetch<{ item: ServerScheduleItem }>(`/schedule/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        ...(patch.time !== undefined ? { time: patch.time } : {}),
        ...(patch.end !== undefined ? { end: patch.end } : {}),
        ...(patch.event !== undefined ? { event: patch.event } : {}),
        ...(patch.location !== undefined ? { location: patch.location } : {}),
        ...(patch.originalTime !== undefined ? { originalTime: patch.originalTime || null } : {}),
        ...(patch.originalEnd !== undefined ? { originalEnd: patch.originalEnd || null } : {}),
        ...(patch.adjustmentReason !== undefined ? { adjustmentReason: patch.adjustmentReason } : {}),
        ...(patch.notify !== undefined ? { notify: patch.notify } : {}),
      }),
    }),
  deleteScheduleItem: (id: number) =>
    apiFetch<{ status: string }>(`/schedule/${id}`, { method: "DELETE" }),
  reorderSchedule: (order: { id: number; position: number }[]) =>
    apiFetch<{ status: string }>("/schedule/reorder", {
      method: "PATCH",
      body: JSON.stringify({ order }),
    }),

  startChat: (name: string, email?: string) =>
    apiFetch<{ chat: LiveChat; position: number; socketToken: string }>("/chat/start", {
      method: "POST",
      body: JSON.stringify({ name, email: email || undefined }),
    }),
  getChat: (id: number) =>
    apiFetch<{ chat: LiveChat; position: number; socketToken: string }>(`/chat/${id}`),
  sendChatMessage: (id: number, body: string) =>
    apiFetch<{ status: string }>(`/chat/${id}`, { method: "POST", body: JSON.stringify({ body }) }),
  attachChatPush: (id: number, endpoint: string) =>
    apiFetch<{ status: string }>(`/chat/${id}/push`, { method: "POST", body: JSON.stringify({ endpoint }) }),
  getChats: () =>
    apiFetch<{ waitingCount: number; queue: LiveChat[]; active: LiveChat[] }>("/chats"),
  claimChat: (id: number) =>
    apiFetch<{ status: string; claimedBy?: string | null }>(`/chat/${id}/claim`, { method: "POST" }),
  unclaimChat: (id: number) =>
    apiFetch<{ status: string }>(`/chat/${id}/unclaim`, { method: "POST" }),
  sendStaffMessage: (id: number, body: string) =>
    apiFetch<{ status: string }>(`/chat/${id}/staff`, { method: "POST", body: JSON.stringify({ body }) }),
  closeChat: (id: number) =>
    apiFetch<{ status: string }>(`/chat/${id}/close`, { method: "POST" }),

  getPushVapidKey: () =>
    apiFetch<{ publicKey: string }>("/push/vapid-key"),
  subscribePush: (subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    role?: "student" | "admin";
    audienceRole?: AudienceRole;
    topic_tournament?: boolean;
    topic_daily?: boolean;
  }) =>
    apiFetch<{ status: string; role?: string; audienceRole?: AudienceRole }>("/push/subscribe", {
      method: "POST",
      body: JSON.stringify(subscription),
    }),
  unsubscribePush: (endpoint: string) =>
    apiFetch<{ status: string }>("/push/unsubscribe", {
      method: "POST",
      body: JSON.stringify({ endpoint }),
    }),
  broadcastPush: (payload: {
    title?: string;
    body: string;
    severity?: "standard" | "schedule_change" | "urgent";
    audienceRole?: AudienceRole;
    sendPush?: boolean;
  }) =>
    apiFetch<{ announcement: ServerAnnouncement; pushStats: { targeted: number; sent: number; pruned: number } }>("/push/broadcast", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  previewAdminPush: (payload: {
    title?: string;
    body?: string;
    severity?: "standard" | "schedule_change" | "urgent";
  }) =>
    apiFetch<{ pushStats: { targeted: number; sent: number; pruned: number } }>("/push/preview-admin", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  submitArrivalPlan: (payload: {
    role: "competitor" | "coach" | "parent";
    arrivalMethod: string;
    arrivalWindow: string;
  }) =>
    apiFetch<{ status: string }>("/arrival-plan", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getLiveState: async (): Promise<LiveStateResponse> => {
    try {
      const raw = await apiFetch<{
        serverTime: string;
        siteConfig: SiteConfig;
        settings: Record<string, string>;
        schedule: ServerScheduleItem[];
        announcements: ServerAnnouncement[];
      }>("/api/live/state");
      return {
        serverTime: raw.serverTime,
        siteConfig: raw.siteConfig,
        settings: raw.settings || {},
        schedule: (raw.schedule || []).map(serverScheduleToSchedule),
        announcements: (raw.announcements || []).map(serverUpdateToUpdate),
      };
    } catch {
      const [schedRes, annRes, setRes] = await Promise.all([
        apiFetch<{ schedule: ServerScheduleItem[] }>("/schedule"),
        apiFetch<{ announcements: ServerAnnouncement[] }>("/announcements"),
        apiFetch<{ settings: Record<string, string> }>("/settings"),
      ]);
      const settings = setRes.settings || {};
      const sm = settings.site_mode;
      const mode: TournamentMode =
        sm === "countdown"
          ? "PRE_LAUNCH"
          : sm === "tournament"
            ? "LIVE_DAY"
            : sm === "post_event"
              ? "POST_EVENT"
              : "OFFSEASON";
      return {
        serverTime: new Date().toISOString(),
        siteConfig: {
          mode,
          eventName: settings.tournament_name || "LAMT Gold 2027",
          targetTimestamp: settings.tournament_date || "",
          offseasonSubtitle: "",
          showArrivalPrompt: false,
          reminderDays: [30, 14, 7, 2],
        },
        settings,
        schedule: (schedRes.schedule || []).map(serverScheduleToSchedule),
        announcements: (annRes.announcements || []).map(serverUpdateToUpdate),
      };
    }
  },

  updateSiteConfig: (patch: Partial<SiteConfig> & { mode?: TournamentMode; reminderDays?: number[] }) =>
    apiFetch<{ siteConfig: SiteConfig; siteMode: string }>("/site-config", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  cascadeSchedule: (payload: {
    startId: number;
    offsetMinutes: number;
    reason?: string;
    publishUpdate?: boolean;
    sendPush?: boolean;
  }) =>
    apiFetch<{
      status: string;
      updatedCount: number;
      schedule: ServerScheduleItem[];
      announcement: ServerAnnouncement | null;
    }>("/schedule/cascade", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getTelemetry: () => apiFetch<AdminTelemetry>("/admin/telemetry"),
};