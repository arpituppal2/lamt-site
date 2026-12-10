"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import {
  Bell,
  Calendar,
  Check,
  Home,
  Info,
  MapPin,
  Megaphone,
  MessageSquare,
  Send,
} from "lucide-react";
import type {
  AudienceRole,
  ChatMessage,
  ScheduleItem,
  Update,
  LiveChat as LiveChatType,
  TournamentMode,
} from "./types";
import { DEFAULT_SCHEDULE, DEFAULT_UPDATES } from "./types";
import CampusMap, { CAMPUS_VENUES, buildVenueMapsUrl } from "./CampusMap";
import { api, ApiError, CALENDAR_ICS_URL, WS_BASE, type LiveStateResponse } from "../lib/api";
import {
  formatCompetitionDate,
  getVisibleCompetitions,
  isValidRegisterUrl,
  siteModeToTournamentMode,
  parseSiteSettings,
} from "../lib/settings";

type LiveTab = "home" | "updates" | "guide" | "help";
type OffseasonTab = "home" | "info";
type UserRoleChoice = Exclude<AudienceRole, "all">;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const CHAT_ID_KEY = "lamt_live_chat_id";
const SETUP_HIDDEN_KEY = "lamt_live_setup_hidden";
const SEEN_UPDATE_KEY = "lamt_live_seen_update_id";
const SEEN_CHAT_MSG_KEY = "lamt_live_seen_chat_msg_id";
const AUDIENCE_ROLE_KEY = "lamt_live_audience_role";
const ARRIVAL_PLAN_DONE_KEY = "lamt_live_arrival_plan_saved";

const MAX_WS_RETRIES = 5;
const MAX_WS_DELAY_MS = 16_000;
const CHAT_SOCKET_PROTOCOL = "lamt-chat";
const CHAT_SOCKET_TOKEN_PREFIX = "lamt-chat-token.";

function hapticTick() {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(8);
    } catch {}
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      hapticTick();
      return true;
    }
  } catch {}
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.focus();
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    if (ok) hapticTick();
    return ok;
  } catch {
    return false;
  }
}

function getLosAngelesMinutes(epochMs: number): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(epochMs));
    const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
    const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return hh * 60 + mm;
  } catch {
    const d = new Date(epochMs);
    return d.getHours() * 60 + d.getMinutes();
  }
}

function getCountdownPartsFromMs(targetMs: number, nowMs: number) {
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { passed: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  return {
    passed: false,
    days: Math.floor(diff / (1000 * 60 * 60 * 24)),
    hours: Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)),
    minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((diff % (1000 * 60)) / 1000),
  };
}

function sanitizeGeneralVenue(rawLocation: string): string {
  const lower = rawLocation.toLowerCase();
  if (lower.includes("dodd")) return "Dodd Hall";
  if (lower.includes("dickson")) return "Dickson Court North";
  if (lower.includes("parking") || lower.includes("structure 2") || lower.includes("ps2")) {
    return "Parking Structure 2";
  }
  return rawLocation.replace(/\s*\d+[A-Za-z]?(?:\s*,\s*\d+[A-Za-z]?)*$/g, "").trim() || rawLocation;
}

function syncThemeColorMeta(isDark: boolean) {
  const color = isDark ? "#0F2439" : "#226FA8";
  let metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
  if (metas.length === 0) {
    const m = document.createElement("meta");
    m.name = "theme-color";
    document.head.appendChild(m);
    metas = [m];
  }
  for (const m of metas) {
    m.removeAttribute("media");
    m.content = color;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function parseTime(value: string): number {
  const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) return Number.NaN;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  const period = match[3]?.toUpperCase();
  if (period === "PM" && hours !== 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function getTimelineState(schedule: ScheduleItem[], currentMinutes: number) {
  if (currentMinutes < 0) return { currentIdx: -1, nextIdx: -1, progress: 0 };
  const currentIdx = schedule.findIndex((item) => {
    const start = parseTime(item.time);
    const end = parseTime(item.end);
    return currentMinutes >= start && currentMinutes < end;
  });
  const nextIdx = schedule.findIndex((item) => currentMinutes < parseTime(item.time));
  if (currentIdx === -1) return { currentIdx, nextIdx, progress: 0 };
  const start = parseTime(schedule[currentIdx].time);
  const end = parseTime(schedule[currentIdx].end);
  const progress = Math.min(100, Math.max(0, ((currentMinutes - start) / (end - start)) * 100));
  return { currentIdx, nextIdx, progress };
}

function EditorialHeading({ title }: { title: string }) {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-[#0F2439] dark:text-[#F8FAFC]">{title}</h1>
      <div className="mt-3 mb-5 h-[2px] w-full bg-[#FFD100]" />
    </div>
  );
}

function LiveScheduleTimeline({
  schedule,
  eventTitle,
  eventDateLabel,
  serverOffsetMs,
  loading,
  desktopMode = false,
}: {
  schedule: ScheduleItem[];
  eventTitle: string;
  eventDateLabel: string;
  serverOffsetMs: number;
  loading: boolean;
  desktopMode?: boolean;
}) {
  const [nowMinutes, setNowMinutes] = useState<number>(-1);

  useEffect(() => {
    const update = () => setNowMinutes(getLosAngelesMinutes(Date.now() + serverOffsetMs));
    const raf = window.requestAnimationFrame(update);
    const id = window.setInterval(update, 30_000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(id);
    };
  }, [serverOffsetMs]);

  if (loading && schedule.length === 0) {
    return (
      <section className="pt-2">
        <EditorialHeading title="Schedule" />
        <div className="grid divide-y divide-[#CBD5E1] dark:divide-white/12">
          <div className="lamt-skeleton my-2 h-14 w-full" />
          <div className="lamt-skeleton my-2 h-14 w-full" />
          <div className="lamt-skeleton my-2 h-14 w-full" />
        </div>
      </section>
    );
  }

  const { currentIdx, nextIdx, progress } = getTimelineState(schedule, nowMinutes);
  const current = schedule[currentIdx];
  const next = current ? schedule[currentIdx + 1] : schedule[nextIdx];
  const afterNext = !current && nextIdx !== -1 ? schedule[nextIdx + 1] : undefined;
  const minsUntilNext = next && nowMinutes >= 0 ? parseTime(next.time) - nowMinutes : Number.NaN;
  const untilLabel =
    Number.isFinite(minsUntilNext) && minsUntilNext > 0
      ? minsUntilNext >= 60
        ? `in ${Math.floor(minsUntilNext / 60)}h ${minsUntilNext % 60}m`
        : `in ${minsUntilNext}m`
      : null;

  return (
    <section className="grid gap-1">
      {schedule.length > 0 && (
        <div
          className={`${
            desktopMode ? "-mx-4 md:mx-0 md:border-r" : "-mx-4"
          } mb-5 border-l-4 border-l-[#226FA8] border-y border-y-[#CBD5E1] bg-[#FFFFFF] px-4 py-3.5`}
        >
          {current ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-block bg-[#FFD100] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0F2439]">
                  HAPPENING NOW
                </span>
                <span className="text-xs font-bold tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                  {current.time} – {current.end}
                </span>
              </div>
              <p className="mt-1.5 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                {current.event}
              </p>
              <p className="text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                {sanitizeGeneralVenue(current.location)}
              </p>
              <div className="mt-2.5 h-[3px] w-full bg-[#CBD5E1] dark:bg-white/12">
                <div className="h-full bg-[#226FA8] dark:bg-[#FFD100]" style={{ width: `${progress}%` }} />
              </div>
              {next && (
                <p className="mt-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Up Next: <span className="font-bold text-[#0F2439] dark:text-[#F8FAFC]">{next.event}</span> at {next.time}
                </p>
              )}
            </>
          ) : next ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-block bg-[#226FA8] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white dark:bg-[#FFD100] dark:text-[#0F2439]">
                  UP NEXT{untilLabel ? ` · ${untilLabel}` : ""}
                </span>
                <span className="text-xs font-bold tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                  {next.time} – {next.end}
                </span>
              </div>
              <p className="mt-1.5 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                {next.event}
              </p>
              <p className="text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                {sanitizeGeneralVenue(next.location)}
              </p>
              {afterNext && (
                <p className="mt-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Then: <span className="font-bold text-[#0F2439] dark:text-[#F8FAFC]">{afterNext.event}</span> at {afterNext.time}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                SCHEDULE STATUS
              </p>
              <p className="mt-1 text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                All scheduled events for today have concluded.
              </p>
            </>
          )}
        </div>
      )}

      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-2xl font-bold tracking-tight text-[#0F2439] dark:text-[#F8FAFC]">
          {eventTitle}
        </h2>
        {eventDateLabel && (
          <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">{eventDateLabel}</span>
        )}
      </div>
      <div className="mt-3 mb-3 h-[2px] w-full bg-[#FFD100]" />

      {schedule.length === 0 ? (
        <p className="py-6 text-sm text-[#64748B] dark:text-[#94A3B8]">
          Schedule blocks will appear here once published.
        </p>
      ) : (
        <div className="divide-y divide-[#CBD5E1] dark:divide-white/12">
          {schedule.map((item, i) => {
            const isNow = i === currentIdx;
            const isDone = currentIdx !== -1 ? i < currentIdx : nextIdx !== -1 && i < nextIdx;
            const isModified = Boolean(item.originalTime || item.originalEnd);
            const venueLabel = sanitizeGeneralVenue(item.location);

            return (
              <div
                key={item.id}
                className={`flex items-start gap-3 py-3.5 transition-colors ${
                  isNow
                    ? `${desktopMode ? "-mx-4 md:mx-0" : "-mx-4"} bg-[#FFFFFF] px-4`
                    : isDone
                      ? "opacity-50"
                      : ""
                }`}
              >
                <div className="w-[76px] shrink-0 tabular-nums">
                  {isModified && (
                    <span className="block text-[11px] font-medium text-[#64748B] line-through dark:text-[#94A3B8]">
                      {item.originalTime || item.time}
                    </span>
                  )}
                  <span className="block text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                    {item.time}
                  </span>
                  <span className="block text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {item.end}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                      {item.event}
                    </span>
                    {isNow && (
                      <span className="inline-block bg-[#FFD100] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0F2439]">
                        NOW
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-[#475569] dark:text-[#CBD5E1]">{venueLabel}</p>
                  {(isModified || item.adjustmentReason) && (
                    <p className="mt-1.5 flex items-center text-xs font-bold text-[#B91C1C] dark:text-[#FCA5A5]">
                      <span
                        aria-hidden="true"
                        className="mr-2 inline-block h-[2px] w-[14px] shrink-0 bg-[#FFD100]"
                      />
                      <span>
                        {isModified
                          ? `Was ${item.originalTime || item.time} – ${item.originalEnd || item.end}${item.adjustmentReason ? ` · ${item.adjustmentReason}` : ""}`
                          : item.adjustmentReason}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function UpdatesFeed({
  updates,
  loading,
  pushSupported,
  pushSubscribed,
  pushBusy,
  onTogglePush,
  desktopMode = false,
}: {
  updates: Update[];
  loading: boolean;
  pushSupported: boolean;
  pushSubscribed: boolean;
  pushBusy: boolean;
  onTogglePush: () => void;
  desktopMode?: boolean;
}) {
  return (
    <div className="grid">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-[#0F2439] dark:text-[#F8FAFC]">
          Live Updates
        </h1>
        {pushSupported && (
          <button
            type="button"
            onClick={onTogglePush}
            disabled={pushBusy}
            className={
              pushSubscribed
                ? "border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-bold text-[#0F2439] dark:border-white/12 dark:bg-[#131C2E] dark:text-[#F8FAFC]"
                : "bg-[#FFD100] px-3 py-2 text-xs font-bold text-[#0F2439] active:scale-[0.98]"
            }
          >
            {pushBusy ? "..." : pushSubscribed ? "Alerts On ✓" : "Notify Me"}
          </button>
        )}
      </div>
      <div className="mt-3 mb-0 h-[2px] w-full bg-[#FFD100]" />

      {loading && updates.length === 0 ? (
        <div className="grid divide-y divide-[#CBD5E1] dark:divide-white/12">
          <div className="lamt-skeleton my-3 h-24 w-full" />
          <div className="lamt-skeleton my-3 h-20 w-full" />
        </div>
      ) : updates.length === 0 ? (
        <p className="py-8 text-sm text-[#64748B] dark:text-[#94A3B8]">
          No updates posted yet.
        </p>
      ) : (
        <div className="divide-y divide-[#CBD5E1] dark:divide-white/12">
          {updates.map((update, index) => {
            const isNewest = index === 0;
            const isUrgent = update.priority === "urgent";
            const isSchedChange = update.priority === "schedule_change";
            return (
              <article
                key={update.id}
                className={`py-4 ${
                  isNewest
                    ? `${desktopMode ? "-mx-4 md:mx-0 md:border-x md:border-[#CBD5E1]" : "-mx-4"} bg-[#FFFFFF] px-4`
                    : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[11px] font-bold uppercase tracking-wider ${
                      isUrgent
                        ? "bg-[#B91C1C] px-1.5 py-0.5 text-white"
                        : isNewest
                          ? "bg-[#FFD100] px-1.5 py-0.5 text-[#0F2439]"
                          : "text-[#226FA8] dark:text-[#FFD100]"
                    }`}
                  >
                    {isUrgent
                      ? "Urgent Alert"
                      : isSchedChange
                        ? "Schedule Change"
                        : isNewest
                          ? "Latest Update"
                          : "Update"}
                  </span>
                  <span className="text-xs font-medium tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                    {update.timestamp}
                  </span>
                </div>
                {update.title && (
                  <h2 className="mt-1.5 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                    {update.title}
                  </h2>
                )}
                <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                  {update.body}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function GuideSection({ isIos, desktopMode = false }: { isIos: boolean; desktopMode?: boolean }) {
  const [selectedVenueId, setSelectedVenueId] = useState<string>(CAMPUS_VENUES[0].id);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function handleCopy(key: string, value: string) {
    const ok = await copyText(value);
    if (!ok) return;
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
  }

  return (
    <div className="grid">
      <EditorialHeading title="Campus Guide" />

      <div className={desktopMode ? "grid gap-6 md:grid-cols-12 md:items-start md:gap-8" : "grid"}>
        <div className={`${desktopMode ? "md:col-span-7" : ""} border border-[#CBD5E1] overflow-hidden`}>
          <CampusMap
            dark={false}
            selectedVenueId={selectedVenueId}
            onSelectVenue={setSelectedVenueId}
            heightClass={desktopMode ? "h-64 sm:h-80 md:h-[460px]" : "h-64 sm:h-80"}
          />
        </div>

        {/* Vertical Venue Directory (zero horizontal scrolling) */}
        <div
          className={`${
            desktopMode ? "md:col-span-5" : "mt-4"
          } divide-y divide-[#CBD5E1] border-t-2 border-t-[#FFD100] border-b border-b-[#CBD5E1]`}
        >
          {CAMPUS_VENUES.map((venue) => {
            const active = selectedVenueId === venue.id;
            const mapsHref = buildVenueMapsUrl(venue, isIos);
            return (
              <article
                key={venue.id}
                className={`py-3.5 transition-colors ${
                  active ? `${desktopMode ? "-mx-4 md:mx-0" : "-mx-4"} bg-[#FFFFFF] px-4` : ""
                }`}
              >
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedVenueId(venue.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]">
                      {venue.role}
                    </p>
                    {active && (
                      <span className="bg-[#FFD100] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0F2439]">
                        Selected
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                    {venue.name}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                    {venue.details}
                  </p>
                </button>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedVenueId(venue.id)}
                  className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] hover:text-[#0F2439] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
                >
                  Focus Pin
                </button>
                <a
                  href={mapsHref}
                  target={isIos ? undefined : "_blank"}
                  rel={isIos ? undefined : "noopener noreferrer"}
                  className="text-xs font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]"
                >
                  OPEN IN MAPS →
                </a>
              </div>
            </article>
            );
          })}
        </div>
      </div>

      {/* Day-of Logistics: 2-Column Editorial Hairline Grid */}
      <section className="mt-7">
        <h2 className="text-lg font-bold text-[#0F2439] dark:text-[#F8FAFC]">Day-of Logistics</h2>
        <div className="mt-2 h-[2px] w-full bg-[#FFD100]" />

        <div
          className={`grid ${
            desktopMode ? "grid-cols-2 md:grid-cols-4" : "grid-cols-2"
          } border-b border-[#CBD5E1]`}
        >
          <div className="border-r border-b md:border-b-0 border-[#CBD5E1] p-3.5">
            <h3 className="inline-block border-b-2 border-[#FFD100] pb-1 text-xs font-bold uppercase tracking-wider text-[#0F2439]">
              Info Desk
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#334155]">
              Dickson Court North is the central hub for packets, lost items, and check-in.
            </p>
          </div>

          <div
            className={`${
              desktopMode ? "md:border-r md:border-b-0" : ""
            } border-b border-[#CBD5E1] p-3.5`}
          >
            <h3 className="inline-block border-b-2 border-[#FFD100] pb-1 text-xs font-bold uppercase tracking-wider text-[#0F2439]">
              Wi-Fi
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#334155]">
              Connect to <strong className="text-[#0F2439]">UCLA-WEB</strong> or{" "}
              <strong className="text-[#0F2439]">eduroam</strong>.
            </p>
            <button
              type="button"
              onClick={() => handleCopy("wifi", "UCLA-WEB")}
              className="mt-2 text-[11px] font-bold uppercase tracking-wider text-[#226FA8] underline underline-offset-4"
            >
              {copiedKey === "wifi" ? "Copied UCLA-WEB ✓" : "Copy Network"}
            </button>
          </div>

          <div className="border-r border-[#CBD5E1] p-3.5">
            <h3 className="inline-block border-b-2 border-[#FFD100] pb-1 text-xs font-bold uppercase tracking-wider text-[#0F2439]">
              Disputes
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#334155]">
              Submit score inquiries at Dickson Court North before lunch ends, or message Help.
            </p>
          </div>

          <div className="p-3.5">
            <h3 className="inline-block border-b-2 border-[#FFD100] pb-1 text-xs font-bold uppercase tracking-wider text-[#B91C1C]">
              Emergency
            </h3>
            <div className="mt-2 flex flex-col gap-1.5 text-xs font-bold">
              <a href="tel:911" className="text-[#B91C1C] underline underline-offset-2">
                Call 911
              </a>
              <a href="tel:3108254321" className="text-[#0F2439] underline underline-offset-2">
                UCPD 310-825-4321
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function LiveChatPanel({
  active,
  liveDayActive,
  desktopMode = false,
  onStaffMessage,
}: {
  active: boolean;
  liveDayActive: boolean;
  desktopMode?: boolean;
  onStaffMessage: (msgId: number) => void;
}) {
  const [chatId, setChatId] = useState<number | null>(null);
  const [socketToken, setSocketToken] = useState<string | null>(null);
  const [chat, setChat] = useState<LiveChatType | null>(null);
  const [name, setName] = useState("");
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);
  const [connectKey, setConnectKey] = useState(0);
  const [wsStatus, setWsStatus] = useState<"connected" | "reconnecting" | "disconnected">("connected");
  const [showReconnectBanner, setShowReconnectBanner] = useState(false);

  useEffect(() => {
    if (wsStatus !== "reconnecting") {
      setShowReconnectBanner(false);
      return;
    }
    const timer = window.setTimeout(() => setShowReconnectBanner(true), 3000);
    return () => window.clearTimeout(timer);
  }, [wsStatus]);

  useEffect(() => {
    if (!liveDayActive) return;
    const stored = Number(window.localStorage.getItem(CHAT_ID_KEY));
    if (!Number.isInteger(stored) || stored <= 0) return;

    let alive = true;
    api
      .getChat(stored)
      .then(({ chat: next, socketToken: token }) => {
        if (!alive) return;
        setChat(next);
        setSocketToken(token);
        setChatId(stored);
        setNotFound(false);
        if (next.status === "closed") {
          window.localStorage.removeItem(CHAT_ID_KEY);
        }
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 401)) {
          window.localStorage.removeItem(CHAT_ID_KEY);
          setNotFound(true);
        } else {
          setError("Could not reach the server to restore your chat.");
        }
      });
    return () => {
      alive = false;
    };
  }, [liveDayActive]);

  useEffect(() => {
    if (!chat) return;
    let maxStaffId = 0;
    for (const msg of chat.messages) {
      if (msg.sender === "staff" && msg.id > maxStaffId) {
        maxStaffId = msg.id;
      }
    }
    if (maxStaffId > 0) {
      onStaffMessage(maxStaffId);
    }
  }, [chat, onStaffMessage]);

  useEffect(() => {
    if (!chatId || !socketToken || chat?.status === "closed") return;
    let alive = true;
    const protocols = [CHAT_SOCKET_PROTOCOL, `${CHAT_SOCKET_TOKEN_PREFIX}${socketToken}`];
    const ws = new WebSocket(`${WS_BASE}/ws/chat`, protocols);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!alive) return;
      retryCountRef.current = 0;
      setWsStatus("connected");
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "message") {
          setChat((prev) => {
            if (!prev) return prev;
            if (prev.messages.some((m) => m.id === msg.id)) return prev;
            const nextMsg: ChatMessage = {
              id: msg.id,
              sender: msg.sender,
              staffName: msg.staffName,
              body: msg.body,
              createdAt: msg.createdAt,
            };
            return { ...prev, messages: [...prev.messages, nextMsg] };
          });
        } else if (msg.type === "claimed") {
          setChat((prev) => (prev ? { ...prev, status: "active" } : prev));
        } else if (msg.type === "unclaimed") {
          setChat((prev) => (prev ? { ...prev, status: "waiting" } : prev));
        } else if (msg.type === "closed") {
          setChat((prev) => (prev ? { ...prev, status: "closed" } : prev));
          window.localStorage.removeItem(CHAT_ID_KEY);
        }
      } catch {}
    };

    ws.onclose = () => {
      if (!alive) return;
      if (retryCountRef.current < MAX_WS_RETRIES) {
        setWsStatus("reconnecting");
        const delay = Math.min(MAX_WS_DELAY_MS, 1000 * Math.pow(2, retryCountRef.current));
        retryCountRef.current += 1;
        reconnectTimeoutRef.current = setTimeout(() => {
          if (alive) setConnectKey((k) => k + 1);
        }, delay);
      } else {
        setWsStatus("disconnected");
      }
    };

    ws.onerror = () => {
      ws.close();
    };

    return () => {
      alive = false;
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      ws.close();
      wsRef.current = null;
    };
  }, [chatId, socketToken, chat?.status, connectKey]);

  useEffect(() => {
    if (!chatId || chat?.status === "closed") return;
    let alive = true;
    const poll = () => {
      api
        .getChat(chatId)
        .then(({ chat: next, socketToken: token }) => {
          if (!alive) return;
          setChat(next);
          if (token) setSocketToken((cur) => cur || token);
          if (next.status === "closed") {
            window.localStorage.removeItem(CHAT_ID_KEY);
          }
        })
        .catch(() => {});
    };
    const interval = window.setInterval(poll, 12_000);
    return () => {
      alive = false;
      window.clearInterval(interval);
    };
  }, [chatId, chat?.status]);

  useEffect(() => {
    if (active) {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [active, chat?.messages.length]);

  async function startChat(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setStarting(true);
    setError(null);
    try {
      const { chat: next, socketToken: token } = await api.startChat(name.trim());
      setChat(next);
      setSocketToken(token);
      retryCountRef.current = 0;
      setWsStatus("connected");
      setChatId(next.id);
      window.localStorage.setItem(CHAT_ID_KEY, String(next.id));
      hapticTick();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    } finally {
      setStarting(false);
    }
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!chatId || !input.trim() || sending) return;
    setSending(true);
    const text = input.trim();
    setInput("");
    try {
      await api.sendChatMessage(chatId, text);
      const { chat: next, socketToken: token } = await api.getChat(chatId);
      setChat(next);
      setSocketToken((current) => current || token);
      setError(null);
      hapticTick();
    } catch (err) {
      setInput(text);
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    } finally {
      setSending(false);
    }
  }

  async function retryConnection() {
    if (!chatId) return;
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
    retryCountRef.current = 0;
    setWsStatus("reconnecting");
    setError(null);
    try {
      const { chat: next, socketToken: token } = await api.getChat(chatId);
      setChat(next);
      setSocketToken(token);
      setConnectKey((k) => k + 1);
    } catch (err) {
      setWsStatus("disconnected");
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    }
  }

  function resetChat() {
    window.localStorage.removeItem(CHAT_ID_KEY);
    setChatId(null);
    setSocketToken(null);
    setChat(null);
    setInput("");
    setError(null);
  }

  async function handleCopyEmail() {
    await copyText("info@lamt.net");
    setCopiedEmail(true);
    window.setTimeout(() => setCopiedEmail(false), 1800);
  }

  if (!liveDayActive) {
    return (
      <div
        className={`grid px-4 pt-5 pb-[calc(76px+env(safe-area-inset-bottom))] ${
          desktopMode ? "md:px-0 md:py-10 md:max-w-3xl" : ""
        }`}
      >
        <EditorialHeading title="Live Help Desk" />
        <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
          Live chat opens on tournament day so staff can assist teams in real time.
        </p>

        <div className="mt-5 border-t border-b border-[#CBD5E1] py-4 dark:border-white/12">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]">
            Direct Contact
          </p>
          <p className="mt-1 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">info@lamt.net</p>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <a
              href="mailto:info@lamt.net"
              className="bg-[#FFD100] px-4 py-2.5 text-xs font-bold text-[#0F2439] active:scale-[0.98]"
            >
              Email Staff
            </a>
            <button
              type="button"
              onClick={handleCopyEmail}
              className="border border-[#CBD5E1] bg-[#FFFFFF] px-4 py-2.5 text-xs font-bold text-[#0F2439] dark:border-white/12 dark:bg-[#131C2E] dark:text-[#F8FAFC]"
            >
              {copiedEmail ? "Copied!" : "Copy Address"}
            </button>
          </div>
        </div>

        <div className="divide-y divide-[#CBD5E1] dark:divide-white/12">
          <Link
            href="/faq"
            className="flex items-center justify-between py-3.5 text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]"
          >
            <span>Registration &amp; Tournament FAQ</span>
            <span aria-hidden="true">→</span>
          </Link>
          <Link
            href="/rules"
            className="flex items-center justify-between py-3.5 text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]"
          >
            <span>Competition Rules &amp; Policies</span>
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    );
  }

  if (!chat) {
    return (
      <div
        className={`grid px-4 pt-5 pb-[calc(76px+env(safe-area-inset-bottom))] ${
          desktopMode ? "md:px-0 md:py-10 md:max-w-3xl" : ""
        }`}
      >
        <EditorialHeading title="Live Help Desk" />

        {notFound && (
          <p className="mb-3 text-xs font-bold text-[#B91C1C] dark:text-[#FCA5A5]">
            Your previous chat could not be restored. Enter your name below to start a new thread.
          </p>
        )}

        <form onSubmit={startChat} className="grid gap-3 pb-5">
          <label className="grid gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              Your Name
            </span>
            <input
              className="w-full border border-[#CBD5E1] bg-[#FFFFFF] px-3.5 py-2.5 text-base text-[#0F2439] placeholder:text-[#64748B] focus:border-[#226FA8] focus:outline-none dark:border-white/12 dark:bg-[#131C2E] dark:text-[#F8FAFC] dark:focus:border-[#FFD100]"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Competitor, coach, or parent name"
              required
            />
          </label>
          {error && <p className="text-xs font-bold text-[#B91C1C] dark:text-[#FCA5A5]">{error}</p>}
          <button
            type="submit"
            disabled={!name.trim() || starting}
            className="justify-self-start bg-[#FFD100] px-5 py-3 text-sm font-bold text-[#0F2439] disabled:opacity-40 active:scale-[0.98]"
          >
            {starting ? "Opening..." : "Open Help Desk"}
          </button>
        </form>

        <div className="grid gap-2.5 border-t border-[#CBD5E1] pt-4 text-xs dark:border-white/12">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              EMAIL STAFF:{" "}
              <a href="mailto:info@lamt.net" className="text-[#0F2439] underline dark:text-[#F8FAFC]">
                info@lamt.net
              </a>
            </span>
            <button
              type="button"
              onClick={handleCopyEmail}
              className="font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]"
            >
              {copiedEmail ? "Copied!" : "Copy"}
            </button>
          </div>
          <p className="font-bold uppercase tracking-wider text-[#B91C1C] dark:text-[#FCA5A5]">
            UCLA EMERGENCY:{" "}
            <a href="tel:911" className="underline">
              911
            </a>{" "}
            or{" "}
            <a href="tel:3108254321" className="underline">
              UCPD 310-825-4321
            </a>
          </p>
        </div>
      </div>
    );
  }

  const firstName = chat.name.trim().split(/\s+/)[0] || "there";
  const createdHour = new Date(chat.createdAt).getHours();
  const dayPart = createdHour < 12 ? "morning" : createdHour < 17 ? "afternoon" : "evening";
  const welcomeMessage: ChatMessage = {
    id: -1,
    sender: "staff",
    body: `Good ${dayPart} ${firstName}, and welcome to the Los Angeles Math Tournament! Send a message here, and we will reply as soon as possible.`,
    createdAt: chat.createdAt,
  };
  const displayMessages = [welcomeMessage, ...chat.messages];

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-[#EEF3F8]">
      <div className={desktopMode ? "px-4 pt-5 md:px-0 md:pt-8" : "px-4 pt-5"}>
        <EditorialHeading title="Live Help Desk" />
      </div>

      {wsStatus === "reconnecting" && showReconnectBanner && (
        <p role="status" className="border-y border-[#FFD100] bg-[#FFD100]/20 px-4 py-1.5 text-xs font-bold text-[#0F2439] dark:text-[#F8FAFC]">
          Reconnecting… Replies may be delayed.
        </p>
      )}
      {wsStatus === "disconnected" && (
        <button
          type="button"
          onClick={retryConnection}
          className="flex w-full items-center justify-between border-y border-[#B91C1C] bg-[#B91C1C]/10 px-4 py-2 text-left text-xs font-bold text-[#B91C1C]"
        >
          <span>Connection lost — tap to retry</span>
          <span aria-hidden="true">↻</span>
        </button>
      )}

      {/* Message bubbles rendered directly on #EEF3F8 canvas (zero outer bordered box) */}
      <div className={`no-scrollbar flex-1 min-h-0 overflow-y-auto px-4 py-3 flex flex-col ${desktopMode ? "md:px-0" : ""}`}>
        {displayMessages.map((m, i) => {
          const prev = displayMessages[i - 1];
          const next = displayMessages[i + 1];
          const isUser = m.sender === "user";
          const formattedTime = new Date(m.createdAt).toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
          });
          const samePrev = prev && prev.sender === m.sender;
          const sameNext = next && next.sender === m.sender;
          const nextTime = next
            ? new Date(next.createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
            : "";
          const showTime = !sameNext || nextTime !== formattedTime;

          return (
            <div
              key={m.id}
              className={`flex flex-col ${isUser ? "items-end" : "items-start"} ${samePrev ? "mt-1" : "mt-3 first:mt-0"}`}
            >
              <div
                className={`max-w-[84%] px-3 py-2 text-sm leading-snug ${
                  isUser
                    ? "bg-[#226FA8] text-white"
                    : "border border-[#CBD5E1] bg-[#FFFFFF] text-[#0F2439] dark:border-white/12 dark:bg-[#131C2E] dark:text-[#F8FAFC]"
                }`}
              >
                <p className="whitespace-pre-line break-words">{m.body}</p>
              </div>
              {showTime && (
                <span className="mt-1 px-0.5 text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                  {formattedTime}
                </span>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Single 1px solid #CBD5E1 top hairline above sticky input/emergency footer */}
      <div
        className={`border-t border-[#CBD5E1] bg-[#FFFFFF] px-4 pt-2.5 pb-[calc(60px+env(safe-area-inset-bottom)+14px)] ${
          desktopMode ? "md:border md:pb-4 md:mb-6" : ""
        }`}
      >
        {error && (
          <p className="mb-2 bg-[#B91C1C]/10 px-3 py-1.5 text-xs font-bold text-[#B91C1C]">
            {error}
          </p>
        )}

        {chat.status === "closed" ? (
          <button type="button" onClick={resetChat} className="w-full bg-[#FFD100] py-2.5 text-sm font-bold text-[#0F2439]">
            Open Help Desk Again
          </button>
        ) : (
          <form onSubmit={send} className="flex items-center gap-2">
            <input
              className="flex-1 min-w-0 border border-[#CBD5E1] bg-[#EEF3F8] px-3 py-2 text-base text-[#0F2439] placeholder:text-[#64748B] focus:border-[#226FA8] focus:outline-none dark:border-white/12 dark:bg-[#0B1220] dark:text-[#F8FAFC] dark:focus:border-[#FFD100]"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onFocus={() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })}
              placeholder="Type a message..."
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              aria-label="Send message"
              className="flex h-10 w-10 shrink-0 items-center justify-center bg-[#FFD100] text-[#0F2439] disabled:opacity-40 active:scale-95"
            >
              <Send size={17} strokeWidth={2} />
            </button>
          </form>
        )}

        <div className="mt-2.5 flex flex-col gap-1 text-xs">
          <div className="flex items-center justify-between gap-2 font-bold text-[#64748B] dark:text-[#94A3B8]">
            <span>
              EMAIL STAFF:{" "}
              <a href="mailto:info@lamt.net" className="text-[#0F2439] underline dark:text-[#F8FAFC]">
                info@lamt.net
              </a>
            </span>
            <button
              type="button"
              onClick={handleCopyEmail}
              className="text-[11px] font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]"
            >
              {copiedEmail ? "Copied!" : "Copy"}
            </button>
          </div>
          <p className="font-bold text-[#B91C1C] dark:text-[#FCA5A5]">
            UCLA EMERGENCY:{" "}
            <a href="tel:911" className="underline">
              911
            </a>{" "}
            or{" "}
            <a href="tel:3108254321" className="underline">
              UCPD 310-825-4321
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}

function SetupCard({
  isStandalone,
  canInstall,
  installFallback,
  isIos,
  pushSupported,
  pushSubscribed,
  pushBusy,
  pushNotice,
  onInstall,
  onTogglePush,
  onDismiss,
}: {
  isStandalone: boolean;
  canInstall: boolean;
  installFallback: boolean;
  isIos: boolean;
  pushSupported: boolean;
  pushSubscribed: boolean;
  pushBusy: boolean;
  pushNotice: string | null;
  onInstall: () => void;
  onTogglePush: () => void;
  onDismiss: () => void;
}) {
  const step1Done = isStandalone;
  const step2Done = isStandalone;
  const step3Done = pushSubscribed;
  const completedCount = Number(step1Done) + Number(step2Done) + Number(step3Done);

  if (completedCount === 3) return null;

  return (
    <section className="border-y border-[#CBD5E1] border-x-0 bg-[#FFFFFF] px-4 py-3.5 dark:border-white/12 dark:bg-[#131C2E]">
      <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-[#CBD5E1] dark:border-white/12">
        <h2 className="text-sm font-bold uppercase tracking-wider text-[#0F2439] dark:text-[#F8FAFC]">
          Set up LAMT Live
        </h2>
        <span className="text-xs font-bold tabular-nums text-[#64748B] dark:text-[#94A3B8]">
          {completedCount} of 3
        </span>
      </div>

      <div className="divide-y divide-[#CBD5E1] dark:divide-white/12">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center border text-[11px] font-bold ${
                step1Done
                  ? "border-[#226FA8] bg-[#226FA8] text-white"
                  : "border-[#CBD5E1] text-[#64748B] dark:border-white/25 dark:text-[#94A3B8]"
              }`}
            >
              {step1Done ? <Check size={12} strokeWidth={2.5} /> : "1"}
            </span>
            <div className="min-w-0">
              <p className={`text-xs font-bold ${step1Done ? "line-through text-[#64748B]" : "text-[#0F2439] dark:text-[#F8FAFC]"}`}>
                Add LAMT Live to your Home Screen
              </p>
              {!step1Done && isIos && (
                <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  In Safari: Share → Add to Home Screen
                </p>
              )}
              {!step1Done && !isIos && (!canInstall || installFallback) && (
                <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Browser menu → Add to Home Screen
                </p>
              )}
            </div>
          </div>
          {!step1Done && canInstall && (
            <button
              type="button"
              onClick={onInstall}
              className="shrink-0 bg-[#FFD100] px-3 py-1.5 text-xs font-bold text-[#0F2439]"
            >
              Install
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 py-2.5">
          <span
            className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center border text-[11px] font-bold ${
              step2Done
                ? "border-[#226FA8] bg-[#226FA8] text-white"
                : "border-[#CBD5E1] text-[#64748B] dark:border-white/25 dark:text-[#94A3B8]"
            }`}
          >
            {step2Done ? <Check size={12} strokeWidth={2.5} /> : "2"}
          </span>
          <p className={`text-xs font-bold ${step2Done ? "line-through text-[#64748B]" : "text-[#0F2439] dark:text-[#F8FAFC]"}`}>
            Open it from your Home Screen
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center border text-[11px] font-bold ${
                step3Done
                  ? "border-[#226FA8] bg-[#226FA8] text-white"
                  : "border-[#CBD5E1] text-[#64748B] dark:border-white/25 dark:text-[#94A3B8]"
              }`}
            >
              {step3Done ? <Check size={12} strokeWidth={2.5} /> : "3"}
            </span>
            <div className="min-w-0">
              <p className={`text-xs font-bold ${step3Done ? "line-through text-[#64748B]" : "text-[#0F2439] dark:text-[#F8FAFC]"}`}>
                Turn on alerts
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                Schedule updates &amp; tournament alerts
              </p>
            </div>
          </div>
          {pushSupported ? (
            <button
              type="button"
              onClick={onTogglePush}
              disabled={pushBusy}
              className={
                pushSubscribed
                  ? "shrink-0 border border-[#CBD5E1] px-3 py-1.5 text-xs font-bold text-[#0F2439] dark:border-white/12 dark:text-[#F8FAFC]"
                  : "shrink-0 bg-[#FFD100] px-3.5 py-2 text-xs font-bold text-[#0F2439]"
              }
            >
              {pushBusy ? "..." : pushSubscribed ? "Alerts On" : "Notify Me"}
            </button>
          ) : (
            <span className="shrink-0 text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8]">
              {isIos && !isStandalone ? "Needs Home Screen" : "Unavailable"}
            </span>
          )}
        </div>
      </div>

      {pushNotice && (
        <p className="mt-2 border-t border-[#CBD5E1] pt-2 text-xs font-bold text-[#B91C1C] dark:border-white/12 dark:text-[#FCA5A5]">
          {pushNotice}
        </p>
      )}

      <div className="mt-2.5 flex items-center justify-between border-t border-[#CBD5E1] pt-2 text-[11px] text-[#64748B] dark:border-white/12 dark:text-[#94A3B8]">
        <span>{3 - completedCount} left</span>
        <button type="button" onClick={onDismiss} className="font-bold underline hover:text-[#0F2439] dark:hover:text-[#F8FAFC]">
          Hide
        </button>
      </div>
    </section>
  );
}

function ArrivalPlanCard({ role }: { role: UserRoleChoice }) {
  const [method, setMethod] = useState<string>("Parent Drop-Off");
  const [windowSlot, setWindowSlot] = useState<string>("8:00-8:30 AM");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(ARRIVAL_PLAN_DONE_KEY) === "1") {
        setSaved(true);
      }
    } catch {}
  }, []);

  async function submitPlan() {
    setSaving(true);
    setError(null);
    try {
      await api.submitArrivalPlan({
        role,
        arrivalMethod: method,
        arrivalWindow: windowSlot,
      });
      setSaved(true);
      hapticTick();
      try {
        window.localStorage.setItem(ARRIVAL_PLAN_DONE_KEY, "1");
      } catch {}
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save arrival plan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="border-t border-b border-[#CBD5E1] bg-[#FFFFFF] px-4 py-4 dark:border-white/12 dark:bg-[#131C2E]">
      <p className="text-[11px] font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]">
        Check-In Capacity Plan
      </p>
      <h3 className="mt-1 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">
        Confirm your campus arrival plan
      </h3>

      {saved ? (
        <div className="mt-3 flex items-center justify-between gap-2 text-xs font-bold text-[#0F2439] dark:text-[#F8FAFC]">
          <span>✓ Arrival plan noted ({method} · {windowSlot})</span>
          <button
            type="button"
            onClick={() => setSaved(false)}
            className="text-[11px] underline text-[#64748B] dark:text-[#94A3B8]"
          >
            Update
          </button>
        </div>
      ) : (
        <div className="mt-3 grid gap-3">
          <div className="grid grid-cols-3 border border-[#CBD5E1] dark:border-white/12 divide-x divide-[#CBD5E1] dark:divide-white/12">
            {["School Bus", "Parent Drop-Off", "Student Parking"].map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setMethod(opt)}
                className={`py-2 px-1 text-[11px] font-bold transition-colors ${
                  method === opt
                    ? "bg-[#226FA8] text-white"
                    : "bg-[#EEF3F8] text-[#0F2439] dark:bg-[#0B1220] dark:text-[#CBD5E1]"
                }`}
              >
                {opt}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 border border-[#CBD5E1] dark:border-white/12 divide-x divide-[#CBD5E1] dark:divide-white/12">
            {["7:30-8:00 AM", "8:00-8:30 AM", "After 8:30 AM"].map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setWindowSlot(opt)}
                className={`py-2 px-1 text-[11px] font-bold tabular-nums transition-colors ${
                  windowSlot === opt
                    ? "bg-[#226FA8] text-white"
                    : "bg-[#EEF3F8] text-[#0F2439] dark:bg-[#0B1220] dark:text-[#CBD5E1]"
                }`}
              >
                {opt}
              </button>
            ))}
          </div>

          {error && <p className="text-xs font-bold text-[#B91C1C]">{error}</p>}

          <button
            type="button"
            onClick={submitPlan}
            disabled={saving}
            className="w-full bg-[#FFD100] py-2.5 text-xs font-bold text-[#0F2439] disabled:opacity-40"
          >
            {saving ? "Saving..." : "Confirm Arrival Window"}
          </button>
        </div>
      )}
    </section>
  );
}

function LivePageContent() {
  const searchParams = useSearchParams();
  const previewRequested = searchParams.get("preview") === "1";
  const pwaRequested = searchParams.get("pwa") === "1";
  const initialTab = searchParams.get("tab");

  const [activeTab, setActiveTab] = useState<LiveTab>(() =>
    initialTab === "updates" || initialTab === "guide" || initialTab === "help" ? initialTab : "home",
  );
  const [offseasonTab, setOffseasonTab] = useState<OffseasonTab>(() =>
    initialTab === "info" ? "info" : "home",
  );
  const [audienceRole, setAudienceRole] = useState<UserRoleChoice>("competitor");
  const [tabDir, setTabDir] = useState<"forward" | "back" | "none">("none");
  const [previewAuthed, setPreviewAuthed] = useState(false);
  const [previewChecked, setPreviewChecked] = useState(false);

  // Staff preview controls
  const [simStandalone, setSimStandalone] = useState(true);
  const [simForcePublicShell, setSimForcePublicShell] = useState(false);

  // App UI & PWA state
  const [online, setOnline] = useState(true);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installFallback, setInstallFallback] = useState(false);
  const [setupHidden, setSetupHidden] = useState(false);
  const [copiedInfoEmail, setCopiedInfoEmail] = useState(false);

  // Live state via SWR (30s interval + focus/visibility/push revalidation)
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [countdownNowMs, setCountdownNowMs] = useState(() => Date.now());
  const [toastUpdate, setToastUpdate] = useState<Update | null>(null);
  const prevTopUpdateIdRef = useRef<number | null>(null);

  // Web Push state
  const [pushSupported, setPushSupported] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState<string | null>(null);

  // Unread indicators
  const [seenUpdateId, setSeenUpdateId] = useState<number>(0);
  const [latestStaffMsgId, setLatestStaffMsgId] = useState<number>(0);
  const [seenStaffMsgId, setSeenStaffMsgId] = useState<number>(0);

  const {
    data: liveState,
    isLoading: liveLoading,
    mutate: mutateLiveState,
  } = useSWR<LiveStateResponse>("lamt:live-state", () => api.getLiveState(), {
    refreshInterval: 30_000,
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
    dedupingInterval: 5_000,
  });

  const schedule = liveState?.schedule ?? DEFAULT_SCHEDULE;
  const updates = liveState?.announcements ?? DEFAULT_UPDATES;
  const parsedSettings = parseSiteSettings(liveState?.settings ?? {});
  const siteConfig = liveState?.siteConfig;
  const tournamentMode: TournamentMode =
    siteConfig?.mode ?? siteModeToTournamentMode(parsedSettings.siteMode);
  const competitions = parsedSettings.competitions;

  useEffect(() => {
    document.documentElement.classList.remove("dark");
    document.documentElement.classList.add("no-scrollbar", "live-pwa-html");
    const raf = window.requestAnimationFrame(() => {
      syncThemeColorMeta(false);
      setOnline(navigator.onLine);

      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        Boolean((navigator as { standalone?: boolean }).standalone);
      setIsStandalone(standalone);

      const ua = navigator.userAgent || "";
      setIsIos(/iPad|iPhone|iPod/.test(ua));

      try {
        setSetupHidden(window.localStorage.getItem(SETUP_HIDDEN_KEY) === "1");
        setSeenUpdateId(Number(window.localStorage.getItem(SEEN_UPDATE_KEY)) || 0);
        setSeenStaffMsgId(Number(window.localStorage.getItem(SEEN_CHAT_MSG_KEY)) || 0);
        const savedRole = window.localStorage.getItem(AUDIENCE_ROLE_KEY);
        if (savedRole === "competitor" || savedRole === "coach" || savedRole === "parent") {
          setAudienceRole(savedRole);
        }
      } catch {}

      const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      setPushSupported(canPush);
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/live", updateViaCache: "none" })
        .then((reg) => {
          reg.update().catch(() => {});
          return reg.pushManager?.getSubscription();
        })
        .then((sub) => {
          if (sub) setPushSubscribed(true);
        })
        .catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      document.documentElement.classList.remove("no-scrollbar", "live-pwa-html");
      window.cancelAnimationFrame(raf);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!previewRequested) return;
    let alive = true;
    api
      .getSession()
      .then((data) => {
        if (!alive) return;
        setPreviewAuthed(Boolean(data.authed));
      })
      .catch(() => {
        if (!alive) return;
        setPreviewAuthed(false);
      })
      .finally(() => {
        if (alive) setPreviewChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [previewRequested]);

  useEffect(() => {
    if (!liveState) return;
    const parsedTime = liveState.serverTime ? Date.parse(liveState.serverTime) : Number.NaN;
    if (Number.isFinite(parsedTime)) {
      setServerOffsetMs(parsedTime - Date.now());
    }
    const newest = liveState.announcements?.[0];
    if (newest) {
      if (prevTopUpdateIdRef.current !== null && newest.id > prevTopUpdateIdRef.current) {
        setToastUpdate(newest);
      }
      prevTopUpdateIdRef.current = Math.max(prevTopUpdateIdRef.current ?? 0, newest.id);
    } else if (prevTopUpdateIdRef.current === null) {
      prevTopUpdateIdRef.current = 0;
    }
  }, [liveState]);

  useEffect(() => {
    if (!toastUpdate) return;
    const t = window.setTimeout(() => setToastUpdate(null), 8_000);
    return () => window.clearTimeout(t);
  }, [toastUpdate]);

  useEffect(() => {
    const refreshNow = () => {
      void mutateLiveState();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshNow();
      }
    };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "lamt-push-received") {
        if (event.data.title || event.data.body) {
          setToastUpdate({
            id: Date.now(),
            title: String(event.data.title || "New Update"),
            body: String(event.data.body || ""),
            timestamp: "Just now",
          });
        }
        refreshNow();
      }
    };

    window.addEventListener("lamt:settings-updated", refreshNow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }
    return () => {
      window.removeEventListener("lamt:settings-updated", refreshNow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, [mutateLiveState]);

  useEffect(() => {
    const id = window.setInterval(() => setCountdownNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  async function selectAudienceRole(nextRole: UserRoleChoice) {
    setAudienceRole(nextRole);
    hapticTick();
    try {
      window.localStorage.setItem(AUDIENCE_ROLE_KEY, nextRole);
    } catch {}
    // Keep existing push subscription aligned with the chosen audience role
    if (pushSubscribed && "serviceWorker" in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration("/live");
        const existing = await reg?.pushManager?.getSubscription();
        const json = existing?.toJSON();
        if (json?.endpoint && json.keys?.p256dh && json.keys?.auth) {
          await api.subscribePush({
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
            role: "student",
            audienceRole: nextRole,
            topic_tournament: true,
          });
        }
      } catch {}
    }
  }

  async function triggerInstall() {
    if (!installPrompt) {
      setInstallFallback(true);
      return;
    }
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstallPrompt(null);
        setIsStandalone(true);
        setInstallFallback(false);
      } else {
        setInstallFallback(true);
      }
    } catch {
      setInstallFallback(true);
    }
  }

  async function toggleNotifications() {
    setPushNotice(null);
    if (!pushSupported) {
      setPushNotice(
        isIos && !isStandalone
          ? "On iPhone/iPad, tap Share → Add to Home Screen first."
          : "Push notifications are not supported in this browser.",
      );
      return;
    }

    setPushBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/live", updateViaCache: "none" });
      await navigator.serviceWorker.ready;

      if (pushSubscribed) {
        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          await api.unsubscribePush(existing.endpoint).catch(() => {});
          await existing.unsubscribe();
        }
        setPushSubscribed(false);
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushNotice("Notifications permission was declined.");
        return;
      }

      const { publicKey } = await api.getPushVapidKey();
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error("Invalid browser subscription payload");
      }
      await api.subscribePush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        role: "student",
        audienceRole,
        topic_tournament: true,
        topic_daily: false,
      });
      setPushSubscribed(true);
      hapticTick();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setPushNotice(msg || "Could not update notification settings.");
    } finally {
      setPushBusy(false);
    }
  }

  function switchTab(nextTab: LiveTab) {
    if (nextTab === activeTab) return;
    hapticTick();
    const TAB_ORDER: LiveTab[] = ["home", "updates", "guide", "help"];
    setTabDir(TAB_ORDER.indexOf(nextTab) >= TAB_ORDER.indexOf(activeTab) ? "forward" : "back");
    setActiveTab(nextTab);
    window.scrollTo({ top: 0, behavior: "auto" });
    if (nextTab === "updates" && updates[0]?.id) {
      setSeenUpdateId(updates[0].id);
      try {
        window.localStorage.setItem(SEEN_UPDATE_KEY, String(updates[0].id));
      } catch {}
    }
    if (nextTab === "help" && latestStaffMsgId > 0) {
      setSeenStaffMsgId(latestStaffMsgId);
      try {
        window.localStorage.setItem(SEEN_CHAT_MSG_KEY, String(latestStaffMsgId));
      } catch {}
    }
  }

  function dismissSetup() {
    setSetupHidden(true);
    try {
      window.localStorage.setItem(SETUP_HIDDEN_KEY, "1");
    } catch {}
  }

  function resetSetupChecklist() {
    setSetupHidden(false);
    try {
      window.localStorage.removeItem(SETUP_HIDDEN_KEY);
    } catch {}
  }

  const latestUpdate = updates[0];
  const hasUnreadUpdates = Boolean(latestUpdate && latestUpdate.id > seenUpdateId && activeTab !== "updates");
  const hasUnreadHelp = latestStaffMsgId > seenStaffMsgId && activeTab !== "help";

  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    const unreadCount = (hasUnreadUpdates ? 1 : 0) + (hasUnreadHelp ? 1 : 0);
    if (unreadCount > 0) {
      nav.setAppBadge?.(unreadCount).catch(() => {});
    } else {
      nav.clearAppBadge?.().catch(() => {});
    }
  }, [hasUnreadUpdates, hasUnreadHelp]);

  if (previewRequested && !previewChecked) {
    return null;
  }

  const isLockedMode = tournamentMode !== "LIVE_DAY";
  const isPreview = previewRequested && previewAuthed && isLockedMode;
  const isPwaPreview = previewRequested && pwaRequested && previewAuthed;
  const showOffseasonShell = (isLockedMode && !isPreview) || (isPwaPreview && simForcePublicShell);
  const effectiveStandalone = isPwaPreview ? simStandalone : isStandalone;

  const visibleComps = getVisibleCompetitions(competitions);
  const activeEvent = visibleComps[0];
  const openRegs = visibleComps.filter((c) => c.registerEnabled && isValidRegisterUrl(c.registerUrl));

  // Target countdown timestamp: strictly driven by Admin site_config or active competition date
  const rawTargetTimestamp = siteConfig?.targetTimestamp?.trim()
    ? siteConfig.targetTimestamp.trim()
    : activeEvent?.date
      ? activeEvent.date.includes("T")
        ? activeEvent.date
        : `${activeEvent.date}T08:00:00-08:00`
      : "";
  const parsedTargetMs = rawTargetTimestamp ? Date.parse(rawTargetTimestamp) : Number.NaN;
  const hasValidTarget = Number.isFinite(parsedTargetMs) && parsedTargetMs > countdownNowMs + serverOffsetMs;
  const countdown = hasValidTarget
    ? getCountdownPartsFromMs(parsedTargetMs, countdownNowMs + serverOffsetMs)
    : null;
  const dynamicEventName =
    siteConfig?.eventName?.trim() || activeEvent?.name?.trim() || "Los Angeles Math Tournament";
  const dynamicDateLabel = activeEvent?.date
    ? formatCompetitionDate(activeEvent.date)
    : Number.isFinite(parsedTargetMs)
      ? new Intl.DateTimeFormat("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone: "America/Los_Angeles",
        }).format(new Date(parsedTargetMs))
      : "";

  async function handleCopyInfoEmail() {
    await copyText("info@lamt.net");
    setCopiedInfoEmail(true);
    window.setTimeout(() => setCopiedInfoEmail(false), 1800);
  }

  const desktopMode = !isPwaPreview;

  const headerChrome = (
    onLogoClick: () => void,
    desktopNavItems: {
      key: string;
      label: string;
      selected: boolean;
      badge?: boolean;
      onClick: () => void;
    }[],
  ) => (
    <header className="sticky top-0 z-50 w-full bg-[#226FA8]">
      <div
        className={`mx-auto flex h-14 items-center justify-between px-4 ${
          desktopMode ? "md:h-16 md:max-w-[1200px] md:px-8" : ""
        }`}
      >
        <button
          type="button"
          onClick={onLogoClick}
          aria-label="Go to LAMT Live Home"
          className="flex items-center gap-2 text-left"
        >
          <Image
            src="/LAMTBear.png"
            alt="LAMT Bear"
            width={36}
            height={28}
            priority
            className="h-7 w-auto shrink-0 object-contain"
          />
          <span className="flex items-baseline">
            <span className="text-base font-bold tracking-tight text-white">LAMT</span>
            <span className="ml-1.5 text-xs font-semibold uppercase tracking-wider text-[#FFD100]">
              LIVE
            </span>
          </span>
        </button>

        <div className="flex items-center gap-1 md:gap-2">
          {desktopMode && (
            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1 mr-2">
              {desktopNavItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onClick}
                  aria-current={item.selected ? "page" : undefined}
                  className={`relative px-3.5 py-2 text-xs font-extrabold uppercase tracking-[0.06em] transition-colors ${
                    item.selected
                      ? "bg-[#FFFFFF] text-[#226FA8]"
                      : "text-white/85 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <span className="relative inline-flex items-center gap-1.5">
                    <span>{item.label}</span>
                    {item.badge && (
                      <span
                        className={`h-[6px] w-[6px] ${
                          item.selected ? "bg-[#226FA8]" : "bg-[#FFD100]"
                        }`}
                      />
                    )}
                  </span>
                </button>
              ))}
              <Link
                href="/"
                className="ml-2 border border-white/35 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-white/90 transition-colors hover:border-[#FFD100] hover:text-[#FFD100]"
              >
                Main Site
              </Link>
            </nav>
          )}

          <button
            type="button"
            onClick={toggleNotifications}
            disabled={pushBusy}
            aria-label={pushSubscribed ? "Turn off push alerts" : "Turn on push alerts"}
            className="relative flex h-9 w-9 items-center justify-center text-white hover:bg-white/10"
          >
            <Bell size={19} strokeWidth={2} />
            {pushSubscribed && (
              <span className="absolute right-1.5 top-1.5 h-[6px] w-[6px] bg-[#FFD100]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );

  // ── OFFSEASON / PRE-LAUNCH / POST-EVENT SHELL ───────────────────────────────────────
  if (showOffseasonShell) {
    const heroHeadline =
      tournamentMode === "POST_EVENT"
        ? `${dynamicEventName} has concluded`
        : "LAMT is currently offseason";
    const heroSubtitle =
      siteConfig?.offseasonSubtitle?.trim() ||
      (dynamicDateLabel
        ? `Come back on ${dynamicDateLabel} for live schedules, campus maps, and real-time tournament updates.`
        : "Check back when tournament dates are announced for live schedules, campus maps, and real-time tournament updates.");

    const offseasonNavTabs: { key: OffseasonTab; label: string; icon: React.ReactNode }[] = [
      { key: "home", label: "HOME", icon: <Home size={19} strokeWidth={2} /> },
      { key: "info", label: "INFO", icon: <Info size={19} strokeWidth={2} /> },
    ];

    const roleCopy: Record<UserRoleChoice, { heading: string; items: { label: string; desc: string; href: string; external?: boolean }[] }> = {
      competitor: {
        heading: "Competitor Resources",
        items: [
          { label: "Official Rules", desc: "Individual rounds, team round & Guts format", href: "/rules" },
          { label: "2026 Exam Archive", desc: "Problems, solutions, and final standings", href: "/archive" },
          { label: "Permitted Materials", desc: "Allowed writing tools & no-calculator policy", href: "/rules" },
        ],
      },
      coach: {
        heading: "Coach Resources",
        items: [
          { label: "Registration & Deadlines", desc: "Roster setup, waivers, and ContestDojo policies", href: "/faq" },
          { label: "ContestDojo Information", desc: "Managing team entries and accommodations", href: "/faq" },
          { label: "Email Staff (info@lamt.net)", desc: "Direct outreach to tournament directors", href: "mailto:info@lamt.net", external: true },
        ],
      },
      parent: {
        heading: "Parent & Guest Guide",
        items: [
          { label: "Parking Structure 2 & Drop-Off", desc: "Westholme Ave & Hilgard Ave directions", href: buildVenueMapsUrl(CAMPUS_VENUES[2], isIos), external: true },
          { label: "Lunch & Day-of Info", desc: "Competitor meals, dietary notes & campus details", href: "/faq" },
          { label: "UCPD Emergency (310-825-4321)", desc: "24/7 campus police dispatch", href: "tel:3108254321", external: true },
        ],
      },
    };

    const currentRoleSection = roleCopy[audienceRole];

    return (
      <div className="live-pwa-root min-h-[100dvh] w-full bg-[#EEF3F8]">
        {isPwaPreview && (
          <div className="mx-auto w-full max-w-[440px] border-x border-b border-[#CBD5E1] bg-[#FFD100] px-4 py-2 text-xs font-bold text-[#0F2439] flex items-center justify-between gap-2">
            <span>Previewing Public Offseason ({tournamentMode})</span>
            <button
              type="button"
              onClick={() => setSimForcePublicShell(false)}
              className="bg-[#0F2439] px-2.5 py-1 text-[11px] font-bold text-white"
            >
              Switch to Live Day
            </button>
          </div>
        )}

        <div
          className={
            desktopMode
              ? "flex min-h-[100dvh] w-full flex-col bg-[#EEF3F8]"
              : "mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col bg-[#EEF3F8] border-x border-[#CBD5E1]"
          }
        >
          {headerChrome(
            () => setOffseasonTab("home"),
            offseasonNavTabs.map((item) => ({
              key: item.key,
              label: item.label,
              selected: offseasonTab === item.key,
              onClick: () => {
                hapticTick();
                setOffseasonTab(item.key);
              },
            })),
          )}

          {offseasonTab === "home" && (
            <div key="offseason-home" className="live-tab-panel--forward flex-1">
              {/* Full-bleed Offseason Hero matching lamt.net */}
              <section className="relative overflow-hidden bg-[#226FA8] text-white">
                <div
                  className={`relative mx-auto px-5 pt-7 pb-8 ${
                    desktopMode ? "max-w-[1200px] md:px-8 md:py-12" : ""
                  }`}
                >
                  <div className="pointer-events-none absolute -bottom-2 right-2 md:right-8 opacity-[0.12]">
                    <Image src="/LAMTBear.png" alt="" width={180} height={140} className="h-32 md:h-40 w-auto object-contain" />
                  </div>

                  <div className="relative z-10 max-w-2xl">
                    <h1 className="text-[26px] md:text-4xl font-bold leading-tight tracking-tight text-white">
                      {heroHeadline}
                    </h1>
                    <div className="mt-3 mb-3 h-[3px] w-[28px] bg-[#FFD100]" />

                    {countdown && !countdown.passed && (
                      <div className="mb-3">
                        <p className="text-xs font-semibold uppercase tracking-wider text-white/85">
                          {dynamicEventName} starts in
                        </p>
                        <p className="mt-1 text-xl md:text-2xl font-bold tabular-nums text-[#FFD100]">
                          {countdown.days}d · {String(countdown.hours).padStart(2, "0")}h ·{" "}
                          {String(countdown.minutes).padStart(2, "0")}m ·{" "}
                          {String(countdown.seconds).padStart(2, "0")}s
                        </p>
                      </div>
                    )}

                    <p className="text-sm md:text-base leading-relaxed text-white/90">{heroSubtitle}</p>

                    {openRegs.length > 0 && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        {openRegs.map((comp) => (
                          <a
                            key={comp.id}
                            href={comp.registerUrl}
                            target={comp.registerUrl.startsWith("/") ? undefined : "_blank"}
                            rel={comp.registerUrl.startsWith("/") ? undefined : "noreferrer"}
                            className="bg-[#FFD100] px-4 py-2.5 text-xs font-bold text-[#0F2439]"
                          >
                            {comp.name ? `Register for ${comp.name}` : "Register"}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* Editorial Canvas Below Hero */}
              <div
                className={`mx-auto w-full px-4 pt-5 pb-24 grid gap-5 ${
                  desktopMode
                    ? "max-w-[1200px] md:grid-cols-12 md:items-start md:gap-8 md:px-8 md:py-10"
                    : ""
                }`}
              >
                {/* Zero-Auth Role Selector */}
                <div className={desktopMode ? "md:col-start-1 md:col-span-7" : ""}>
                  <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                    Select your role
                  </p>
                  <div className="grid grid-cols-3 border border-[#CBD5E1] bg-[#FFFFFF] divide-x divide-[#CBD5E1]">
                    {(
                      [
                        { key: "competitor", label: "Competitor" },
                        { key: "coach", label: "Coach" },
                        { key: "parent", label: "Parent" },
                      ] as const
                    ).map((opt) => {
                      const active = audienceRole === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => selectAudienceRole(opt.key)}
                          className={`py-2.5 text-xs font-bold transition-colors ${
                            active
                              ? "bg-[#226FA8] text-white"
                              : "text-[#0F2439] hover:bg-[#EEF3F8]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3-Step Alert Setup Checklist */}
                {!setupHidden && (
                  <div
                    className={
                      desktopMode
                        ? "md:col-start-8 md:col-span-5 md:row-start-1 md:row-span-2 md:border-x md:border-[#CBD5E1]"
                        : ""
                    }
                  >
                    <SetupCard
                      isStandalone={effectiveStandalone}
                      canInstall={Boolean(installPrompt)}
                      installFallback={installFallback}
                      isIos={isIos}
                      pushSupported={pushSupported}
                      pushSubscribed={pushSubscribed}
                      pushBusy={pushBusy}
                      pushNotice={pushNotice}
                      onInstall={triggerInstall}
                      onTogglePush={toggleNotifications}
                      onDismiss={dismissSetup}
                    />
                  </div>
                )}

                <div
                  className={`grid gap-5 ${
                    desktopMode ? "md:col-start-1 md:col-span-7" : ""
                  }`}
                >
                  {/* Dynamic .ics CTA shown ONLY when a target date is set in Admin */}
                  {hasValidTarget && (
                    <a
                      href={CALENDAR_ICS_URL}
                      download
                      className="flex w-full items-center justify-center gap-2 bg-[#FFD100] px-4 py-3 text-xs font-bold uppercase tracking-wider text-[#0F2439]"
                    >
                      <Calendar size={16} strokeWidth={2} />
                      <span>
                        Add {dynamicDateLabel || dynamicEventName} to Calendar (.ics)
                      </span>
                    </a>
                  )}

                  {/* Final-Week Arrival Plan Card (toggled by Admin site_config) */}
                  {siteConfig?.showArrivalPrompt && <ArrivalPlanCard role={audienceRole} />}

                  {/* Role-Filtered Editorial Links */}
                  <section>
                    <h2 className="inline-block border-b-2 border-[#FFD100] pb-1 text-sm font-bold uppercase tracking-wider text-[#0F2439]">
                      {currentRoleSection.heading}
                    </h2>
                    <div className="mt-2 divide-y divide-[#CBD5E1] border-t border-b border-[#CBD5E1]">
                      {currentRoleSection.items.map((item) =>
                        item.external ? (
                          <a
                            key={item.label}
                            href={item.href}
                            target={item.href.startsWith("http") ? "_blank" : undefined}
                            rel={item.href.startsWith("http") ? "noopener noreferrer" : undefined}
                            className="flex items-center justify-between gap-3 py-3.5"
                          >
                            <div>
                              <p className="text-sm font-bold text-[#0F2439]">{item.label}</p>
                              <p className="mt-0.5 text-xs text-[#64748B]">{item.desc}</p>
                            </div>
                            <span aria-hidden="true" className="text-sm font-bold text-[#226FA8]">→</span>
                          </a>
                        ) : (
                          <Link key={item.label} href={item.href} className="flex items-center justify-between gap-3 py-3.5">
                            <div>
                              <p className="text-sm font-bold text-[#0F2439]">{item.label}</p>
                              <p className="mt-0.5 text-xs text-[#64748B]">{item.desc}</p>
                            </div>
                            <span aria-hidden="true" className="text-sm font-bold text-[#226FA8]">→</span>
                          </Link>
                        ),
                      )}
                    </div>
                  </section>
                </div>
              </div>
            </div>
          )}

          {offseasonTab === "info" && (
            <div
              key="offseason-info"
              className={`live-tab-panel--forward mx-auto w-full flex-1 px-4 pt-5 pb-24 ${
                desktopMode ? "max-w-[1200px] md:px-8 md:py-10" : ""
              }`}
            >
              <div className={desktopMode ? "max-w-3xl" : ""}>
                <EditorialHeading title="Tournament Info" />

              <div className="grid divide-y divide-[#CBD5E1] border-b border-[#CBD5E1] dark:divide-white/12 dark:border-white/12">
                <section className="pb-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]">
                    Overview
                  </p>
                  <h2 className="mt-1 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                    {dynamicEventName}
                  </h2>
                  {dynamicDateLabel && (
                    <p className="mt-1 text-sm font-bold text-[#226FA8] dark:text-[#FFD100]">
                      {dynamicDateLabel} · UCLA Campus
                    </p>
                  )}
                  <p className="mt-1.5 text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                    Hosted on the UCLA campus across Dodd Hall and Dickson Court North, with visitor drop-off at Parking Structure 2.
                  </p>
                </section>

                <section className="py-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#226FA8] dark:text-[#FFD100]">
                    Contact Staff
                  </p>
                  <p className="mt-1 text-base font-bold text-[#0F2439] dark:text-[#F8FAFC]">info@lamt.net</p>
                  <div className="mt-3 flex flex-wrap gap-2.5">
                    <a
                      href="mailto:info@lamt.net"
                      className="bg-[#FFD100] px-4 py-2.5 text-xs font-bold text-[#0F2439]"
                    >
                      Email info@lamt.net
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyInfoEmail}
                      className="border border-[#CBD5E1] bg-[#FFFFFF] px-4 py-2.5 text-xs font-bold text-[#0F2439] dark:border-white/12 dark:bg-[#131C2E] dark:text-[#F8FAFC]"
                    >
                      {copiedInfoEmail ? "Copied!" : "Copy Address"}
                    </button>
                  </div>
                </section>

                <Link href="/rules" className="flex items-center justify-between py-3.5 text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                  <span>Competition Rules</span>
                  <span aria-hidden="true">→</span>
                </Link>
                <Link href="/faq" className="flex items-center justify-between py-3.5 text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                  <span>FAQ &amp; Registration</span>
                  <span aria-hidden="true">→</span>
                </Link>
                <Link href="/archive" className="flex items-center justify-between py-3.5 text-sm font-bold text-[#0F2439] dark:text-[#F8FAFC]">
                  <span>Past Exams &amp; Archive</span>
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
              </div>
            </div>
          )}

          {/* Fixed Bottom 2-Tab Bar (hidden on laptop/desktop unless simulating ?pwa=1) */}
          <nav
            aria-label="Offseason navigation"
            className={`fixed bottom-0 inset-x-0 z-50 border-t border-[#CBD5E1] bg-[#226FA8] pb-[env(safe-area-inset-bottom)] after:content-[''] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[120px] after:bg-[#226FA8] ${
              isPwaPreview ? "mx-auto w-full max-w-[440px]" : "w-full md:hidden"
            }`}
          >
            <div className="grid h-[60px] grid-cols-2">
              {offseasonNavTabs.map((item) => {
                const selected = offseasonTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      hapticTick();
                      setOffseasonTab(item.key);
                    }}
                    aria-current={selected ? "page" : undefined}
                    className={`relative flex h-full flex-col items-center justify-end gap-1 pb-2 text-[11px] uppercase tracking-[0.06em] transition-colors ${
                      selected
                        ? "bg-[#FFFFFF] font-bold text-[#226FA8] dark:bg-[#F8FAFC] dark:text-[#0F2439]"
                        : "font-medium text-white/[0.75] hover:text-white"
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      </div>
    );
  }

  // ── LIVE_DAY TOURNAMENT SHELL ──────────────────────────────────────────────────────────
  const rawEventTitle = activeEvent?.name?.trim() || siteConfig?.eventName?.trim() || "";
  const eventTitle = rawEventTitle
    ? /schedule$/i.test(rawEventTitle)
      ? rawEventTitle
      : `${rawEventTitle} Schedule`
    : "Schedule";
  const eventDateLabel = dynamicDateLabel;
  const tabAnimClass =
    tabDir === "forward" ? "live-tab-panel--forward" : tabDir === "back" ? "live-tab-panel--back" : "";

  const liveNavTabs: { key: LiveTab; label: string; badge?: boolean; icon: React.ReactNode }[] = [
    { key: "home", label: "HOME", icon: <Home size={19} strokeWidth={2} /> },
    { key: "updates", label: "UPDATES", badge: hasUnreadUpdates, icon: <Megaphone size={19} strokeWidth={2} /> },
    { key: "guide", label: "GUIDE", icon: <MapPin size={19} strokeWidth={2} /> },
    { key: "help", label: "HELP", badge: hasUnreadHelp, icon: <MessageSquare size={19} strokeWidth={2} /> },
  ];

  return (
    <div
      className={`live-pwa-root w-full bg-[#EEF3F8] dark:bg-[#0B1220] ${
        activeTab === "help" ? "flex flex-col h-[100dvh] overflow-hidden" : "min-h-[100dvh]"
      }`}
    >
      {isPwaPreview && (
        <div className="mx-auto w-full max-w-[440px] border-x border-b border-[#CBD5E1] bg-[#FFD100] px-4 py-2 text-xs font-bold text-[#0F2439] flex flex-wrap items-center justify-between gap-2">
          <span>PWA Preview ({tournamentMode})</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSimForcePublicShell(true)}
              className="bg-[#0F2439] px-2 py-1 text-[11px] font-bold text-white"
            >
              Offseason View
            </button>
            <button
              type="button"
              onClick={() => setSimStandalone((v) => !v)}
              className="border border-[#0F2439] px-2 py-1 text-[11px] font-bold"
            >
              {simStandalone ? "Standalone" : "Browser"}
            </button>
            {setupHidden && (
              <button
                type="button"
                onClick={resetSetupChecklist}
                className="border border-[#0F2439] px-2 py-1 text-[11px] font-bold"
              >
                Reset Setup
              </button>
            )}
          </div>
        </div>
      )}

      {isPreview && !isPwaPreview && (
        <div className="w-full border-b border-[#CBD5E1] bg-[#FFD100]">
          <div className="mx-auto w-full max-w-[1200px] px-4 md:px-8 py-2 text-xs font-bold text-[#0F2439] flex flex-wrap items-center justify-between gap-2">
            <span>Staff preview — public in {tournamentMode}</span>
            <div className="flex gap-3">
              <Link href="/admin" className="underline">Admin</Link>
              <Link href="/live?preview=1&pwa=1" className="underline">PWA Preview</Link>
            </div>
          </div>
        </div>
      )}

      <div
        className={`${
          isPwaPreview
            ? "mx-auto flex w-full max-w-[440px] flex-col border-x border-[#CBD5E1] bg-[#EEF3F8]"
            : "flex w-full flex-col bg-[#EEF3F8]"
        } ${activeTab === "help" ? "flex-1 min-h-0" : "min-h-[100dvh]"}`}
      >
        {headerChrome(
          () => switchTab("home"),
          liveNavTabs.map((item) => ({
            key: item.key,
            label: item.label,
            selected: activeTab === item.key,
            badge: item.badge,
            onClick: () => switchTab(item.key),
          })),
        )}

        <main
          className={
            activeTab === "help"
              ? desktopMode
                ? "mx-auto w-full max-w-4xl flex-1 min-h-0 flex flex-col p-0 md:px-8"
                : "flex-1 min-h-0 flex flex-col p-0"
              : desktopMode
                ? "mx-auto w-full max-w-[1200px] flex-1 px-4 pt-5 pb-24 md:px-8 md:py-10"
                : "flex-1 px-4 pt-5 pb-24"
          }
        >
          {!online && (
            <div className={`${activeTab === "help" ? "mx-4 mt-4" : "mb-4"} border-l-4 border-l-[#B91C1C] bg-[#FFFFFF] px-3.5 py-2.5 text-xs font-bold text-[#B91C1C] dark:bg-[#131C2E] dark:text-[#FCA5A5]`}>
              Offline — showing cached schedule and campus guide.
            </div>
          )}

          {toastUpdate && (
            <div className={`${activeTab === "help" ? "mx-4 mt-4" : "mb-4"} flex items-center justify-between gap-3 bg-[#FFD100] px-3.5 py-2.5 text-xs font-bold text-[#0F2439]`}>
              <button
                type="button"
                onClick={() => {
                  setToastUpdate(null);
                  switchTab("updates");
                }}
                className="flex-1 text-left truncate"
              >
                New Update: {toastUpdate.title || toastUpdate.body} — Tap to view
              </button>
              <button type="button" onClick={() => setToastUpdate(null)} className="shrink-0 underline">
                Dismiss
              </button>
            </div>
          )}

          {pushNotice && (setupHidden || activeTab !== "home") && (
            <div className={`${activeTab === "help" ? "mx-4 mt-4" : "mb-4"} flex items-center justify-between gap-2 border border-[#CBD5E1] bg-[#FFFFFF] px-3.5 py-2 text-xs font-bold text-[#0F2439] dark:border-white/12 dark:bg-[#131C2E] dark:text-[#F8FAFC]`}>
              <span>{pushNotice}</span>
              <button type="button" onClick={() => setPushNotice(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {activeTab === "home" && (
            <div
              key="tab-home"
              className={`${tabAnimClass} grid gap-5 ${
                desktopMode ? "md:grid-cols-12 md:items-start md:gap-8" : ""
              }`}
            >
              {latestUpdate && (
                <section
                  className={`${
                    desktopMode
                      ? "-mx-4 md:mx-0 md:col-start-9 md:col-span-4 md:row-start-1 md:border-r"
                      : "-mx-4"
                  } border-l-4 border-l-[#FFD100] border-t border-t-[#CBD5E1] border-b border-b-[#CBD5E1] bg-[#FFFFFF] px-4 py-3.5`}
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#226FA8]">
                    LATEST UPDATE · {latestUpdate.timestamp}
                  </p>
                  {latestUpdate.title && (
                    <h2 className="mt-1 text-base font-bold text-[#0F2439]">
                      {latestUpdate.title}
                    </h2>
                  )}
                  <p className="mt-1 line-clamp-2 text-sm text-[#334155]">
                    {latestUpdate.body}
                  </p>
                  <button
                    type="button"
                    onClick={() => switchTab("updates")}
                    className="mt-2 text-xs font-bold uppercase tracking-wider text-[#226FA8] underline underline-offset-4"
                  >
                    READ FULL UPDATE →
                  </button>
                </section>
              )}

              {!setupHidden && (
                <div
                  className={
                    desktopMode
                      ? `-mx-4 md:mx-0 md:col-start-9 md:col-span-4 ${
                          latestUpdate ? "md:row-start-2" : "md:row-start-1"
                        } md:border-x md:border-[#CBD5E1]`
                      : "-mx-4"
                  }
                >
                  <SetupCard
                    isStandalone={effectiveStandalone}
                    canInstall={Boolean(installPrompt)}
                    installFallback={installFallback}
                    isIos={isIos}
                    pushSupported={pushSupported}
                    pushSubscribed={pushSubscribed}
                    pushBusy={pushBusy}
                    pushNotice={pushNotice}
                    onInstall={triggerInstall}
                    onTogglePush={toggleNotifications}
                    onDismiss={dismissSetup}
                  />
                </div>
              )}

              <div
                className={
                  desktopMode
                    ? "md:col-start-1 md:col-span-8 md:row-start-1 md:row-span-3 min-w-0"
                    : "min-w-0"
                }
              >
                <LiveScheduleTimeline
                  schedule={schedule}
                  eventTitle={eventTitle}
                  eventDateLabel={eventDateLabel}
                  serverOffsetMs={serverOffsetMs}
                  loading={!liveState && liveLoading}
                  desktopMode={desktopMode}
                />
              </div>
            </div>
          )}

          {activeTab === "updates" && (
            <div key="tab-updates" className={`${tabAnimClass} ${desktopMode ? "md:max-w-3xl" : ""}`}>
              <UpdatesFeed
                updates={updates}
                loading={!liveState && liveLoading}
                pushSupported={pushSupported}
                pushSubscribed={pushSubscribed}
                pushBusy={pushBusy}
                onTogglePush={toggleNotifications}
                desktopMode={desktopMode}
              />
            </div>
          )}

          {activeTab === "guide" && (
            <div key="tab-guide" className={tabAnimClass}>
              <GuideSection isIos={isIos} desktopMode={desktopMode} />
            </div>
          )}

          <div className={activeTab === "help" ? `${tabAnimClass} flex-1 min-h-0 flex flex-col` : "hidden"}>
            <LiveChatPanel
              active={activeTab === "help"}
              liveDayActive={tournamentMode === "LIVE_DAY" || isPreview}
              desktopMode={desktopMode}
              onStaffMessage={(id) => {
                setLatestStaffMsgId((prev) => Math.max(prev, id));
                if (activeTab === "help") {
                  setSeenStaffMsgId((prev) => Math.max(prev, id));
                  try {
                    window.localStorage.setItem(SEEN_CHAT_MSG_KEY, String(id));
                  } catch {}
                }
              }}
            />
          </div>
        </main>

        {/* Fixed 4-Tab Editorial Bottom Nav Bar (mobile & ?pwa=1 preview only) */}
        <nav
          aria-label="Live tournament navigation"
          className={`fixed bottom-0 inset-x-0 z-50 border-t border-[#CBD5E1] bg-[#226FA8] pb-[env(safe-area-inset-bottom)] after:content-[''] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[120px] after:bg-[#226FA8] ${
            isPwaPreview ? "mx-auto w-full max-w-[440px]" : "w-full md:hidden"
          }`}
        >
          <div className="grid h-[60px] grid-cols-4">
            {liveNavTabs.map((item) => {
              const selected = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => switchTab(item.key)}
                  aria-current={selected ? "page" : undefined}
                  className={`relative flex h-full flex-col items-center justify-end gap-1 pb-2 text-[11px] uppercase tracking-[0.06em] transition-colors ${
                    selected
                      ? "bg-[#FFFFFF] font-bold text-[#226FA8] dark:bg-[#F8FAFC] dark:text-[#0F2439]"
                      : "font-medium text-white/[0.75] hover:text-white"
                  }`}
                >
                  <span className="relative">
                    {item.icon}
                    {item.badge && (
                      <span
                        className={`absolute -right-1.5 -top-1 h-[6px] w-[6px] ${
                          selected ? "bg-[#226FA8] dark:bg-[#0F2439]" : "bg-[#FFD100]"
                        }`}
                      />
                    )}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}

export default function LivePage() {
  return (
    <Suspense fallback={null}>
      <LivePageContent />
    </Suspense>
  );
}
