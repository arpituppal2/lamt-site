"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import QRCode from "qrcode";
import useSWR from "swr";
import {
  Bell,
  Check,
  Home,
  MapPin,
  Megaphone,
  MessageSquare,
  Send,
} from "lucide-react";
import type {
  ChatMessage,
  ScheduleItem,
  Update,
  LiveChat as LiveChatType,
  TournamentMode,
} from "./types";
import { DEFAULT_SCHEDULE, DEFAULT_UPDATES } from "./types";
import CampusMap, { CAMPUS_VENUES, buildVenueMapsUrl } from "./CampusMap";
import { api, ApiError, WS_BASE, type LiveStateResponse } from "../lib/api";
import { useInstallPlatform } from "../lib/pwa";
import {
  formatCompetitionDate,
  getVisibleCompetitions,
  isValidRegisterUrl,
  normalizeEventTimestamp,
  siteModeToTournamentMode,
  parseSiteSettings,
} from "../lib/settings";

type LiveTab = "home" | "updates" | "guide" | "help";

const CHAT_ID_KEY = "lamt_live_chat_id";
const SETUP_HIDDEN_KEY = "lamt_live_setup_hidden";
const SEEN_UPDATE_KEY = "lamt_live_seen_update_id";
const SEEN_CHAT_MSG_KEY = "lamt_live_seen_chat_msg_id";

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
  const color = isDark ? "#0F2439" : "#2774AE";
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
}: {
  schedule: ScheduleItem[];
  eventTitle: string;
  eventDateLabel: string;
  serverOffsetMs: number;
  loading: boolean;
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
        <div className="-mx-4 sm:mx-0 sm:border-r mb-5 border-l-4 border-l-[#226FA8] border-y border-y-[#CBD5E1] bg-[#FFFFFF] px-4 py-3.5">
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
                    ? "-mx-4 sm:mx-0 sm:border-x sm:border-[#CBD5E1] bg-[#FFFFFF] px-4"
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
  pushSubscribed,
  pushBusy,
  pushNotice,
  onTogglePush,
}: {
  updates: Update[];
  loading: boolean;
  pushSubscribed: boolean;
  pushBusy: boolean;
  pushNotice: string | null;
  onTogglePush: () => void;
}) {
  return (
    <div className="grid">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-[#0F2439]">
          Live Updates
        </h1>
        <button
          type="button"
          onClick={onTogglePush}
          disabled={pushBusy}
          aria-label={pushSubscribed ? "Turn off push alerts" : "Turn on push alerts"}
          title={pushSubscribed ? "Push alerts on — click to turn off" : "Turn on push alerts"}
          className={`relative flex h-9 w-9 shrink-0 items-center justify-center transition-colors active:scale-[0.96] ${
            pushSubscribed
              ? "bg-[#FFD100] text-[#0F2439]"
              : "border border-[#CBD5E1] bg-[#FFFFFF] text-[#0F2439] hover:border-[#226FA8]"
          }`}
        >
          <Bell size={19} strokeWidth={2} />
          {pushSubscribed && (
            <span className="absolute right-1.5 top-1.5 h-[6px] w-[6px] bg-[#0F2439]" />
          )}
        </button>
      </div>
      <div className="mt-3 mb-0 h-[2px] w-full bg-[#FFD100]" />
      {pushNotice && (
        <p className="mt-3 border-l-4 border-l-[#FFD100] bg-[#FFFFFF] px-3 py-2 text-xs font-bold text-[#0F2439]">
          {pushNotice}
        </p>
      )}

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
                    ? "-mx-4 sm:mx-0 sm:border-x sm:border-[#CBD5E1] bg-[#FFFFFF] px-4"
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

function GuideSection({ isIos }: { isIos: boolean }) {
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

      <div className="grid">
        <div className="border border-[#CBD5E1] overflow-hidden">
          <CampusMap
            dark={false}
            selectedVenueId={selectedVenueId}
            onSelectVenue={setSelectedVenueId}
            heightClass="h-64 sm:h-72"
          />
        </div>

        {/* Vertical Venue Directory (zero horizontal scrolling) */}
        <div className="mt-4 divide-y divide-[#CBD5E1] border-t-2 border-t-[#FFD100] border-b border-b-[#CBD5E1]">
          {CAMPUS_VENUES.map((venue) => {
            const active = selectedVenueId === venue.id;
            const mapsHref = buildVenueMapsUrl(venue, isIos);
            return (
              <article
                key={venue.id}
                className={`py-3.5 transition-colors ${
                  active ? "-mx-4 sm:mx-0 sm:border-x sm:border-[#CBD5E1] bg-[#FFFFFF] px-4" : ""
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

        <div className="grid grid-cols-2 border-b border-[#CBD5E1]">
          <div className="border-r border-b border-[#CBD5E1] p-3.5">
            <h3 className="inline-block border-b-2 border-[#FFD100] pb-1 text-xs font-bold uppercase tracking-wider text-[#0F2439]">
              Info Desk
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#334155]">
              Dickson Court North is the central hub for packets, lost items, and check-in.
            </p>
          </div>

          <div className="border-b border-[#CBD5E1] p-3.5">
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
  isPwaApp = true,
  onStaffMessage,
}: {
  active: boolean;
  liveDayActive: boolean;
  isPwaApp?: boolean;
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

  useEffect(() => {
    if (!chatId || !liveDayActive || chat?.status === "closed") return;
    if (!("serviceWorker" in navigator)) return;
    let alive = true;
    navigator.serviceWorker
      .getRegistration("/live")
      .then((reg) => reg?.pushManager?.getSubscription())
      .then((sub) => {
        if (alive && sub?.endpoint) {
          return api.attachChatPush(chatId, sub.endpoint);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [chatId, liveDayActive, chat?.status]);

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
        className={`grid px-4 pt-5 ${
          isPwaApp ? "pb-[calc(76px+env(safe-area-inset-bottom))]" : "pb-10"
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
        className={`grid px-4 pt-5 ${
          isPwaApp ? "pb-[calc(76px+env(safe-area-inset-bottom))]" : "pb-10"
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
    <div
      className={`flex flex-col bg-[#EEF3F8] ${
        isPwaApp ? "flex-1 min-h-0" : "h-[600px] max-h-[70dvh]"
      }`}
    >
      <div className="px-4 pt-5">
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
      <div className="no-scrollbar flex-1 min-h-0 overflow-y-auto px-4 py-3 flex flex-col">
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
        className={`border-t border-[#CBD5E1] bg-[#FFFFFF] px-4 pt-2.5 ${
          isPwaApp
            ? "pb-[calc(60px+env(safe-area-inset-bottom)+14px)] sm:border-x"
            : "border border-[#CBD5E1] pb-4 mb-4 sm:mx-4"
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
  isIpad,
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
  isIpad: boolean;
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
                  Tap Share [↑] in the {isIpad ? "top-right toolbar" : "bottom toolbar"} → Add to Home Screen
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

function LivePageContent() {
  const searchParams = useSearchParams();
  const previewRequested = searchParams.get("preview") === "1";
  const pwaRequested = searchParams.get("pwa") === "1";
  const sourcePwa = searchParams.get("source") === "pwa";
  const initialTab = searchParams.get("tab");

  const [activeTab, setActiveTab] = useState<LiveTab>(() =>
    initialTab === "updates" || initialTab === "guide" || initialTab === "help" ? initialTab : "home",
  );
  const [tabDir, setTabDir] = useState<"forward" | "back" | "none">("none");
  const [previewAuthed, setPreviewAuthed] = useState(false);
  const [previewChecked, setPreviewChecked] = useState(false);

  // Staff preview controls
  const [simStandalone, setSimStandalone] = useState(true);
  const [simForcePublicShell, setSimForcePublicShell] = useState(false);

  // App UI & PWA state
  const {
    isStandalone,
    isIosOrIpad,
    isIpad,
    showAppPrompt,
    deferredInstallPrompt,
    triggerInstall: triggerPlatformInstall,
    promptInstallOnce,
  } = useInstallPlatform();
  const [online, setOnline] = useState(true);
  const [installFallback, setInstallFallback] = useState(false);
  const [setupHidden, setSetupHidden] = useState(false);
  // QR code for laptops. It opens /live?install=1 on a phone, which asks for the app.
  const [liveQr, setLiveQr] = useState<string | null>(null);

  // Live state via SWR (30s interval + focus/visibility/push revalidation)
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [countdownNowMs, setCountdownNowMs] = useState(() => Date.now());
  const [toastUpdate, setToastUpdate] = useState<Update | null>(null);
  const prevTopUpdateIdRef = useRef<number | null>(null);

  // Web Push state
  const [pushSupported, setPushSupported] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(false);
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

      try {
        setSetupHidden(window.localStorage.getItem(SETUP_HIDDEN_KEY) === "1");
        setSeenUpdateId(Number(window.localStorage.getItem(SEEN_UPDATE_KEY)) || 0);
        setSeenStaffMsgId(Number(window.localStorage.getItem(SEEN_CHAT_MSG_KEY)) || 0);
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

    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      document.documentElement.classList.remove("no-scrollbar", "live-pwa-html");
      window.cancelAnimationFrame(raf);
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

  async function triggerInstall() {
    const outcome = await triggerPlatformInstall();
    if (outcome === "accepted") {
      setInstallFallback(false);
    } else {
      setInstallFallback(true);
    }
  }

  async function toggleNotifications() {
    setPushNotice(null);
    if (!pushSupported) {
      setPushNotice(
        isIosOrIpad && !isStandalone
          ? isIpad
            ? "On iPad, tap Share [↑] in the top-right toolbar → Add to Home Screen first."
            : "On iPhone, tap Share [↑] in the bottom toolbar → Add to Home Screen first."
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
        audienceRole: "all",
        topic_tournament: true,
        topic_daily: false,
      });
      setPushSubscribed(true);
      try {
        const activeChatId = Number(window.localStorage.getItem(CHAT_ID_KEY));
        if (activeChatId > 0) {
          void api.attachChatPush(activeChatId, json.endpoint).catch(() => {});
        }
      } catch {}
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

  const isLockedMode = tournamentMode !== "LIVE_DAY";
  const isPreview = previewRequested && previewAuthed && isLockedMode;
  const isPwaPreview = previewRequested && pwaRequested && previewAuthed;
  const isPwaApp = isStandalone || sourcePwa || isPwaPreview;
  const showOffseasonShell = (isLockedMode && !isPreview) || (isPwaPreview && simForcePublicShell);
  const effectiveStandalone = isPwaPreview ? simStandalone : isStandalone;
  // The install CTA belongs on the public page. Inside the app shell there is nothing to install.
  const showInstallCta = !isPwaApp && showAppPrompt;

  // A phone that connects by scanning the QR code on this page lands on /live?install=1.
  // Ask for the app once per browser session: wait for the browser's install offer, then open it.
  useEffect(() => {
    if (searchParams.get("install") !== "1") return;
    if (!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "")) return;
    try {
      if (sessionStorage.getItem("lamt-live-qr-install-done") === "1") return;
      sessionStorage.setItem("lamt-live-qr-install-done", "1");
    } catch {}
    void promptInstallOnce();
  }, [searchParams, promptInstallOnce]);

  useEffect(() => {
    if (isPwaApp || liveQr) return;
    let active = true;
    const url = `${window.location.origin}/live?install=1`;
    QRCode.toDataURL(url, {
      margin: 1,
      width: 320,
      errorCorrectionLevel: "M",
      color: { dark: "#0F2439", light: "#00000000" },
    })
      .then((dataUrl) => {
        if (active) setLiveQr(dataUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isPwaApp, liveQr]);

  useEffect(() => {
    document.documentElement.dataset.lamtPwa = isPwaApp ? "1" : "0";
    window.dispatchEvent(new Event("lamt:pwa-mode"));
    return () => {
      delete document.documentElement.dataset.lamtPwa;
      window.dispatchEvent(new Event("lamt:pwa-mode"));
    };
  }, [isPwaApp]);

  if (previewRequested && !previewChecked) {
    return null;
  }

  const visibleComps = getVisibleCompetitions(competitions);
  const activeEvent = visibleComps[0];
  const openRegs = visibleComps.filter((c) => c.registerEnabled && isValidRegisterUrl(c.registerUrl));

  // Target countdown timestamp: keep /live and homepage synchronized to one exact source
  const rawTargetTimestamp = normalizeEventTimestamp(
    siteConfig?.targetTimestamp?.trim() || activeEvent?.date || "",
  );
  const parsedTargetMs = rawTargetTimestamp ? Date.parse(rawTargetTimestamp) : Number.NaN;
  const hasValidTarget = Number.isFinite(parsedTargetMs) && parsedTargetMs > countdownNowMs + serverOffsetMs;
  const countdown = hasValidTarget
    ? getCountdownPartsFromMs(parsedTargetMs, countdownNowMs + serverOffsetMs)
    : null;
  const dynamicEventName =
    siteConfig?.eventName?.trim() || activeEvent?.name?.trim() || "LAMT Gold 2027";
  const dynamicDateLabel = formatCompetitionDate(rawTargetTimestamp);

  const pwaHeaderChrome = (onLogoClick: () => void) => (
    <header className="sticky top-0 z-50 w-full bg-[#2774AE]">
      <div className={`mx-auto flex h-14 items-center justify-between px-6 max-w-2xl ${isPwaPreview ? "" : "sm:max-w-[540px]"}`}>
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
      </div>
    </header>
  );

  // ── OFFSEASON / PRE-LAUNCH / POST-EVENT SHELL ───────────────────────────────────────
  if (showOffseasonShell) {
    const heroHeadline =
      tournamentMode === "POST_EVENT"
        ? `${dynamicEventName} has concluded`
        : dynamicEventName;
    const heroSubtitle =
      siteConfig?.offseasonSubtitle?.trim() ||
      (dynamicDateLabel
        ? `Come back on ${dynamicDateLabel} for live schedules, campus maps, and real-time tournament updates.`
        : "Check back when tournament dates are announced for live schedules, campus maps, and real-time tournament updates.");

    const reminderDaysList: number[] =
      Array.isArray((siteConfig as { reminderDays?: number[] } | undefined)?.reminderDays) &&
      (siteConfig as { reminderDays?: number[] }).reminderDays!.length > 0
        ? (siteConfig as { reminderDays?: number[] }).reminderDays!
        : [30, 14, 7, 2];

    const notificationBanner =
      pushSupported && !pushSubscribed && !notifBannerDismissed ? (
        <div className="border-b border-[#CBD5E1] border-l-4 border-l-[#FFD100] bg-[#FFFFFF] px-4 py-2.5 text-[#0F2439]">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[#0F2439]">
                Enable Tournament Notifications
              </p>
              <p className="text-[11px] text-[#475569]">
                Automatic alerts {reminderDaysList.join(", ")} days out plus live schedule updates.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void toggleNotifications()}
                className="bg-[#FFD100] px-3 py-1.5 text-xs font-extrabold text-[#0F2439] transition-colors hover:bg-[#FFB81C] disabled:opacity-50"
              >
                {pushBusy ? "..." : "Enable Alerts"}
              </button>
              <button
                type="button"
                aria-label="Dismiss notification banner"
                onClick={() => setNotifBannerDismissed(true)}
                className="px-1.5 py-1 text-sm font-bold text-[#64748B] hover:text-[#0F2439]"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      ) : null;

    const offseasonStage = (
      <>
        <section
          className={`hero-stage relative flex flex-col items-start justify-start overflow-hidden bg-[var(--ucla-blue)] px-5 pt-8 pb-12 text-left text-white transition-colors duration-300 sm:px-8 md:px-16 ${
            isPwaApp ? "" : "lg:min-h-[calc(100vh-56px)] lg:justify-center lg:py-0"
          }`}
        >
          <div className="parallax-slow pointer-events-none absolute hidden select-none right-[-4%] bottom-[-4%] w-[clamp(280px,46vw,440px)] opacity-50 sm:block lg:top-0 lg:right-0 lg:bottom-0 lg:left-0 lg:w-auto lg:opacity-100 lg:flex lg:items-center lg:justify-end lg:pr-[2%]">
            <Image
              src="/LAMTBear.png"
              alt=""
              width={700}
              height={700}
              priority
              className="hero-bear-img h-auto w-full lg:w-[clamp(320px,52vw,860px)] max-w-[92vw] max-h-full object-contain"
            />
          </div>

          <div
            className={`hero-copy relative z-10 w-full ${
              isPwaPreview ? "" : "max-w-5xl py-4 sm:py-6 lg:-translate-y-6"
            }`}
          >
            <div className="min-w-0 max-w-2xl">
              <h1
                className={`hero-animate-words hero-run mb-4 font-bold leading-[1.05] tracking-tight text-white sm:mb-5 ${
                  isPwaPreview ? "text-[28px]" : "text-[clamp(2.35rem,min(7.5vw,12vh),6.5rem)] lg:whitespace-nowrap lg:text-[clamp(2.5rem,5.2vw,5rem)]"
                }`}
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                <span className="word">{heroHeadline}</span>
              </h1>
              <div className={`program-rule rule-run mb-6 h-[4px] bg-[var(--ucla-gold)] sm:mb-7 ${isPwaPreview ? "w-10" : "w-12"}`} />

              {countdown && !countdown.passed && (
                <div className="mb-5">
                  <p className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white/85">
                    {dynamicEventName} starts in
                  </p>
                  <p
                    className={`mt-1.5 font-bold tabular-nums text-[#FFD100] ${
                      isPwaPreview ? "text-xl" : "text-2xl sm:text-3xl"
                    }`}
                  >
                    {countdown.days}d · {String(countdown.hours).padStart(2, "0")}h ·{" "}
                    {String(countdown.minutes).padStart(2, "0")}m ·{" "}
                    {String(countdown.seconds).padStart(2, "0")}s
                  </p>
                </div>
              )}

              <p
                className={`leading-normal text-white/90 ${
                  isPwaPreview ? "text-sm" : "text-[clamp(0.95rem,2.4vw,1.25rem)]"
                }`}
              >
                {heroSubtitle}
              </p>

              {(openRegs.length > 0 || showInstallCta) && (
                <div className="mt-6 flex flex-col items-stretch gap-3 sm:items-start">
                  {openRegs.map((comp) => (
                    <a
                      key={comp.id}
                      href={comp.registerUrl}
                      target={comp.registerUrl.startsWith("/") ? undefined : "_blank"}
                      rel={comp.registerUrl.startsWith("/") ? undefined : "noreferrer"}
                      className="w-full sm:w-auto text-center bg-[#FFD100] px-5 py-3 text-sm font-extrabold text-[#0F2439] transition-all duration-150 hover:bg-[#FFB81C] active:scale-[0.98]"
                    >
                      {comp.name ? `Register for ${comp.name}` : "Register"}
                    </a>
                  ))}
                  {showInstallCta && (
                    <button
                      type="button"
                      onClick={() => void triggerInstall()}
                      className="w-full sm:w-auto border-2 border-white bg-transparent px-5 py-2.5 text-sm font-extrabold text-white transition-all duration-150 hover:bg-white hover:text-[#2774AE] active:scale-[0.98]"
                    >
                      Install LAMT Live
                    </button>
                  )}
                </div>
              )}
            </div>

            {!isPwaPreview && liveQr && (
              // The QR code is for a laptop screen. A phone that is already here gets the install button instead.
              <div className="mt-8 hidden w-fit md:block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={liveQr}
                  alt="QR code that opens LAMT Live on your phone"
                  width={128}
                  height={128}
                  className="h-28 w-28 border-2 border-[var(--ucla-gold)] p-1.5"
                />
                <div className="min-w-0">
                  <p className="mt-2 text-xs font-extrabold uppercase tracking-wider text-white">
                    Get LAMT Live on your phone
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="border-t-2 border-[#FFD100] bg-[#EEF3F8] px-6 py-8 text-[#0F2439] md:hidden">
          <div className="mx-auto max-w-2xl">
            <h2 className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#226FA8]">
              Tournament Snapshot
            </h2>
            <dl className="mt-3 divide-y divide-[#CBD5E1] border-y border-[#CBD5E1]">
              <div className="py-3">
                <dt className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748B]">
                  Date &amp; Check-In
                </dt>
                <dd className="mt-0.5 text-sm font-bold text-[#0F2439]">
                  Saturday, Feb 27, 2027 · 8:00 AM PST
                </dd>
              </div>
              <div className="py-3">
                <dt className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748B]">
                  Location
                </dt>
                <dd className="mt-0.5 text-sm font-bold text-[#0F2439]">
                  UCLA · Dickson Court North &amp; Dodd Hall
                </dd>
              </div>
            </dl>

            {liveState && liveState.schedule.length > 0 && (
              <div className="mt-6">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#2774AE]">
                    Tentative Schedule
                  </h3>
                  <span className="text-[11px] font-bold text-[#64748B]">
                    Subject to change
                  </span>
                </div>
                <div className="mt-2 divide-y divide-[#CBD5E1] border-y border-[#CBD5E1]">
                  {liveState.schedule.map((block) => (
                    <div key={block.id} className="grid grid-cols-[92px_1fr] gap-3 py-2.5 text-sm">
                      <span className="font-bold tabular-nums text-[#0F2439]">
                        {block.time}
                        {block.end ? `–${block.end}` : ""}
                      </span>
                      <div>
                        <p className="font-bold text-[#0F2439]">{block.event}</p>
                        {block.location && (
                          <p className="text-xs text-[#64748B]">{block.location}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
              <a
                href="https://drive.google.com/file/d/1lb2FEwj2jX_bonqElGbYXsoDJIMs8M6g/view?usp=sharing"
                target="_blank"
                rel="noreferrer"
                className="block border border-[#0F2439] bg-white px-4 py-2.5 text-center text-xs font-extrabold uppercase tracking-wider text-[#0F2439] transition-all duration-150 hover:bg-[#0F2439] hover:text-white active:scale-[0.98]"
              >
                ContestDojo Registration Guide →
              </a>
              <Link
                href="/"
                className="block border border-[#0F2439] bg-white px-4 py-2.5 text-center text-xs font-extrabold uppercase tracking-wider text-[#0F2439] transition-all duration-150 hover:bg-[#0F2439] hover:text-white active:scale-[0.98]"
              >
                Main Website (lamt.net) →
              </Link>
              <a
                href="mailto:info@lamt.net"
                className="block border border-[#0F2439] bg-white px-4 py-2.5 text-center text-xs font-extrabold uppercase tracking-wider text-[#0F2439] transition-all duration-150 hover:bg-[#0F2439] hover:text-white active:scale-[0.98] sm:col-span-2"
              >
                Email Us (info@lamt.net) →
              </a>
            </div>
          </div>
        </section>
      </>
    );

    if (isPwaApp) {
      return (
        <div className="live-pwa-root min-h-[100dvh] w-full bg-[var(--ucla-blue)]">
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
              isPwaPreview
                ? "mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col border-x border-[#CBD5E1] bg-[var(--ucla-blue)]"
                : "flex min-h-[100dvh] w-full flex-col bg-[var(--ucla-blue)]"
            }
          >
            {pwaHeaderChrome(() => {})}
            {notificationBanner}
            {offseasonStage}
          </div>
        </div>
      );
    }

    return (
      <div className="live-pwa-root w-full bg-[var(--ucla-blue)]">
        {offseasonStage}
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
      className={`live-pwa-root w-full bg-[#EEF3F8] ${
        activeTab === "help" && isPwaApp ? "flex flex-col h-[100dvh] overflow-hidden" : "min-h-[100dvh]"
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
          <div className="mx-auto w-full sm:max-w-[540px] px-4 py-2 text-xs font-bold text-[#0F2439] flex flex-wrap items-center justify-between gap-2">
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
        } ${activeTab === "help" && isPwaApp ? "flex-1 min-h-0" : "min-h-[100dvh]"}`}
      >
        {isPwaApp ? (
          pwaHeaderChrome(() => switchTab("home"))
        ) : (
          <div className="w-full border-b border-[#CBD5E1] bg-[#FFFFFF]">
            <div className="mx-auto flex w-full sm:max-w-[540px] flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <nav aria-label="Tournament Day sections" className="flex flex-wrap items-center gap-1.5">
                {liveNavTabs.map((item) => {
                  const selected = activeTab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => switchTab(item.key)}
                      aria-current={selected ? "page" : undefined}
                      className={`relative px-3.5 py-2 text-xs font-extrabold uppercase tracking-[0.06em] transition-colors ${
                        selected
                          ? "bg-[#226FA8] text-white"
                          : "text-[#0F2439] hover:bg-[#EEF3F8]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span>{item.label}</span>
                        {item.badge && (
                          <span className={`h-[6px] w-[6px] ${selected ? "bg-[#FFD100]" : "bg-[#B91C1C]"}`} />
                        )}
                      </span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>
        )}
        <main
          className={
            activeTab === "help"
              ? `mx-auto w-full ${isPwaPreview ? "" : "sm:max-w-[540px]"} flex-1 min-h-0 flex flex-col p-0`
              : `mx-auto w-full ${isPwaPreview ? "" : "sm:max-w-[540px]"} flex-1 px-4 pt-5 ${
                  isPwaApp ? "pb-24" : "pb-12"
                }`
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
            <div key="tab-home" className={`${tabAnimClass} grid gap-5`}>
              {latestUpdate && (
                <section className="-mx-4 sm:mx-0 sm:border-x border-l-4 border-l-[#FFD100] border-t border-t-[#CBD5E1] border-b border-b-[#CBD5E1] bg-[#FFFFFF] px-4 py-3.5">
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
                <div className="-mx-4 sm:mx-0 sm:border-x sm:border-[#CBD5E1]">
                  <SetupCard
                    isStandalone={effectiveStandalone}
                    canInstall={Boolean(deferredInstallPrompt)}
                    installFallback={installFallback}
                    isIos={isIosOrIpad}
                    isIpad={isIpad}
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

              <div className="min-w-0">
                <LiveScheduleTimeline
                  schedule={schedule}
                  eventTitle={eventTitle}
                  eventDateLabel={eventDateLabel}
                  serverOffsetMs={serverOffsetMs}
                  loading={!liveState && liveLoading}
                />
              </div>
            </div>
          )}

          {activeTab === "updates" && (
            <div key="tab-updates" className={tabAnimClass}>
              <UpdatesFeed
                updates={updates}
                loading={!liveState && liveLoading}
                pushSubscribed={pushSubscribed}
                pushBusy={pushBusy}
                pushNotice={pushNotice}
                onTogglePush={toggleNotifications}
              />
            </div>
          )}

          {activeTab === "guide" && (
            <div key="tab-guide" className={tabAnimClass}>
              <GuideSection isIos={isIosOrIpad} />
            </div>
          )}

          <div className={activeTab === "help" ? `${tabAnimClass} flex-1 min-h-0 flex flex-col` : "hidden"}>
            <LiveChatPanel
              active={activeTab === "help"}
              liveDayActive={tournamentMode === "LIVE_DAY" || isPreview}
              isPwaApp={isPwaApp}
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

        {/* Fixed 4-Tab Editorial Bottom Nav Bar (standalone PWA / ?pwa=1 only) */}
        {isPwaApp && (
          <nav
            aria-label="Live tournament navigation"
            className={`fixed bottom-0 inset-x-0 z-50 border-t border-[#CBD5E1] bg-[#2774AE] after:content-[''] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[120px] after:bg-[#2774AE] ${
              isPwaPreview ? "mx-auto w-full max-w-[440px]" : "w-full"
            }`}
          >
            <div className={`grid grid-cols-4 ${isPwaPreview ? "" : "mx-auto w-full sm:max-w-[540px]"}`}>
              {liveNavTabs.map((item) => {
                const selected = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => switchTab(item.key)}
                    aria-current={selected ? "page" : undefined}
                    className={`relative flex h-[calc(60px+env(safe-area-inset-bottom))] flex-col items-center justify-end gap-1 pt-2 pb-[calc(8px+env(safe-area-inset-bottom))] text-[11px] uppercase tracking-[0.06em] transition-colors ${
                      selected
                        ? "bg-[#FFFFFF] font-bold text-[#2774AE] after:content-[''] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[120px] after:bg-[#FFFFFF]"
                        : "font-medium text-white/[0.75] hover:text-white"
                    }`}
                  >
                    <span className="relative">
                      {item.icon}
                      {item.badge && (
                        <span
                          className={`absolute -right-1.5 -top-1 h-[6px] w-[6px] ${
                            selected ? "bg-[#226FA8]" : "bg-[#FFD100]"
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
        )}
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
