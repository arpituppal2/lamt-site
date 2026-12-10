"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import { BellIcon, CalendarIcon, ChatBubbleIcon, PaperPlaneIcon, TrashIcon } from "@radix-ui/react-icons";
import type { ScheduleItem, Update, LiveChat as LiveChatType, User, TournamentMode } from "../live/types";
import { api, ApiError, type AdminTelemetry } from "../lib/api";
import { hasProfanity } from "../lib/profanity";
import {
  formatCompetitionDate,
  isValidRegisterUrl,
  parseSiteSettings,
  siteModeToTournamentMode,
  tournamentModeToSiteMode,
  type Competition,
  type SiteMode,
} from "../lib/settings";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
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

function LoginScreen({ onLogin }: { onLogin: (user: { id: number; name: string; role: string }) => void }) {
  const [pw, setPw] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setErr(null);
    try {
      const data = await api.login(pw, name);
      onLogin(data.user);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) setErr("Incorrect password or unknown name.");
        else if (error.status === 403) setErr(error.message);
        else if (error.status === 429) setErr("Too many attempts. Wait a minute and try again.");
        else setErr(error.message);
      } else {
        setErr("Could not reach the server.");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="admin-auth-shell">
      <section className="admin-auth-panel">
        <div className="admin-auth-panel__heading">
          <h2>Sign in to operations</h2>
        </div>
        <form onSubmit={submit} className="admin-auth-form">
            <label className="ops-field">
              <span>Staff name</span>
              <input
                className={`ops-input ${err ? "ops-input--error" : ""}`}
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Your full name"
                autoComplete="name"
              />
            </label>
            <label className="ops-field">
              <span>Admin password</span>
              <input
                className={`ops-input ${err ? "ops-input--error" : ""}`}
                type="password"
                value={pw}
                onChange={(event) => setPw(event.target.value)}
                autoComplete="current-password"
              />
            </label>
            {err && <p className="ops-alert ops-alert--error">{err}</p>}
            <button type="submit" disabled={pending || !pw || !name} className="ops-button ops-button--gold w-full disabled:opacity-40">
              {pending ? "Signing in…" : "Enter control room"}
              <span aria-hidden="true">→</span>
            </button>
          </form>
          <Link href="/" className="admin-auth-back">← Back to the public site</Link>
      </section>
    </div>
  );
}

function AnnouncementsTab({
  updates,
  studentPushSubscribers,
  isTournamentDay,
  onBroadcast,
  onPreviewAdmin,
  onDelete,
  onEdit,
}: {
  updates: Update[];
  studentPushSubscribers: number;
  isTournamentDay: boolean;
  onBroadcast: (payload: {
    title?: string;
    body: string;
    severity: "standard" | "schedule_change" | "urgent";
    audienceRole?: "all";
    sendPush: boolean;
  }) => Promise<void>;
  onPreviewAdmin: (payload: {
    title?: string;
    body?: string;
    severity?: "standard" | "schedule_change" | "urgent";
  }) => Promise<{ pushStats: { targeted: number; sent: number; pruned: number } }>;
  onDelete: (id: number) => Promise<void>;
  onEdit: (id: number, patch: { title?: string; body?: string; notify?: boolean }) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [severity, setSeverity] = useState<"standard" | "schedule_change" | "urgent">("standard");
  const [notifyOnPost, setNotifyOnPost] = useState(true);
  const [confirmArm, setConfirmArm] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const holdIntervalRef = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [previewPending, setPreviewPending] = useState(false);
  const [broadcastFeedback, setBroadcastFeedback] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [notifyOnEdit, setNotifyOnEdit] = useState(false);
  const [editPending, setEditPending] = useState(false);

  async function executeBroadcast() {
    if (!isTournamentDay || !body.trim()) return;
    if (hasProfanity(title) || hasProfanity(body)) {
      setError("Profanity is not allowed.");
      return;
    }
    setPending(true);
    setError(null);
    setBroadcastFeedback(null);
    try {
      await onBroadcast({
        title: title.trim() || undefined,
        body: body.trim(),
        severity,
        audienceRole: "all",
        sendPush: notifyOnPost,
      });
      setTitle("");
      setBody("");
      setSeverity("standard");
      setConfirmArm(false);
      setHoldProgress(0);
      setBroadcastFeedback(
        notifyOnPost
          ? `Broadcast posted & dispatched to ${studentPushSubscribers} Live subscriber(s).`
          : "Update posted silently to Live Updates.",
      );
      window.setTimeout(() => setBroadcastFeedback(null), 4000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  function startHoldBroadcast() {
    if (!isTournamentDay || !body.trim() || pending) return;
    if (!notifyOnPost) {
      void executeBroadcast();
      return;
    }
    if (holdIntervalRef.current) window.clearInterval(holdIntervalRef.current);
    const start = Date.now();
    holdIntervalRef.current = window.setInterval(() => {
      const pct = Math.min(100, ((Date.now() - start) / 800) * 100);
      setHoldProgress(pct);
      if (pct >= 100) {
        if (holdIntervalRef.current) window.clearInterval(holdIntervalRef.current);
        holdIntervalRef.current = null;
        void executeBroadcast();
      }
    }, 25);
  }

  function cancelHoldBroadcast() {
    if (holdIntervalRef.current) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    setHoldProgress(0);
  }

  async function addUpdate() {
    if (!body.trim()) return;
    if (hasProfanity(title) || hasProfanity(body)) {
      setError("Profanity is not allowed.");
      return;
    }
    if (notifyOnPost && !confirmArm) {
      setConfirmArm(true);
      return;
    }
    await executeBroadcast();
  }

  function startEdit(update: Update) {
    setEditingId(update.id);
    setEditTitle(update.title || "");
    setEditBody(update.body);
    setNotifyOnEdit(false);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditTitle("");
    setEditBody("");
    setNotifyOnEdit(false);
  }

  async function saveEdit(id: number) {
    if (!editBody.trim()) return;
    setEditPending(true);
    try {
      await onEdit(id, {
        title: editTitle.trim() || undefined,
        body: editBody.trim(),
        notify: notifyOnEdit,
      });
      cancelEdit();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    } finally {
      setEditPending(false);
    }
  }

  async function removeUpdate(update: Update) {
    setError(null);
    try {
      await onDelete(update.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    }
  }

  const previewTitle =
    severity === "urgent"
      ? `URGENT: ${title.trim() || "LAMT Alert"}`
      : severity === "schedule_change"
        ? `Schedule Update: ${title.trim() || "Timing Adjusted"}`
        : title.trim() || "LAMT Live Update";

  return (
    <div className="grid gap-5">
      <section className="border-t-2 border-[var(--color-border)] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-extrabold text-[var(--color-text)]">Broadcast & Announcements</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={previewPending}
              onClick={async () => {
                setError(null);
                setBroadcastFeedback(null);
                setPreviewPending(true);
                try {
                  const res = await onPreviewAdmin({
                    title: title.trim() || undefined,
                    body: body.trim() || undefined,
                    severity,
                  });
                  setBroadcastFeedback(
                    `Ops preview sent to ${res.pushStats.sent}/${res.pushStats.targeted} LAMT Ops device(s).`
                  );
                } catch (err) {
                  setError(err instanceof ApiError ? err.message : "Could not send Ops preview.");
                } finally {
                  setPreviewPending(false);
                }
              }}
              className="border border-[var(--ucla-blue)] bg-white px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[var(--ucla-blue)] transition-colors hover:bg-[var(--ucla-blue)] hover:text-white disabled:opacity-40"
            >
              {previewPending ? "Sending Preview..." : "Preview on LAMT Ops"}
            </button>
            <span className="border border-[var(--color-border)] px-2 py-0.5 text-xs font-extrabold tabular-nums text-[var(--color-text-muted)]">
              {studentPushSubscribers} student device{studentPushSubscribers === 1 ? "" : "s"} subscribed
            </span>
          </div>
        </div>

        {!isTournamentDay && (
          <p className="mt-3 border-l-4 border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-xs font-bold text-[var(--color-text-muted)] dark:bg-[#000000]">
            Broadcast &amp; Announcements are disabled outside Tournament Day. Switch to Tournament Day in Settings to post updates or send push alerts.
          </p>
        )}

        <fieldset
          disabled={!isTournamentDay}
          className={`mt-5 grid gap-4 border-0 p-0 ${
            !isTournamentDay ? "pointer-events-none select-none opacity-45 grayscale" : ""
          }`}
        >
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: "standard", label: "Standard" },
                { key: "schedule_change", label: "Schedule Change" },
                { key: "urgent", label: "Urgent" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  setSeverity(opt.key);
                  setConfirmArm(false);
                }}
                className={`min-h-[44px] border-2 px-3 py-2 text-xs font-extrabold uppercase tracking-wider transition-colors ${
                  severity === opt.key
                    ? opt.key === "urgent"
                      ? "border-[#B33A2B] bg-[#B33A2B] text-white"
                      : "border-[var(--ucla-blue)] bg-[var(--ucla-blue)] text-white dark:border-[var(--ucla-gold)] dark:bg-[var(--ucla-gold)] dark:text-[#000000]"
                    : "border-[var(--color-border)] text-[var(--color-text-secondary)] hover:border-[var(--ucla-gold)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <input
            className="lamt-input"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setConfirmArm(false);
            }}
            placeholder="Title (optional)"
          />
          <textarea
            className="lamt-textarea"
            value={body}
            onChange={(event) => {
              setBody(event.target.value);
              setConfirmArm(false);
            }}
            placeholder="Update text..."
          />

          {/* Mobile Lock-Screen Preview */}
          <div className="border border-[var(--color-divider)] bg-[var(--color-surface-2)] dark:bg-[#000000] p-3.5">
            <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--color-text-muted)]">
              Lock-Screen Push Preview
            </p>
            <div className="border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[var(--color-text-muted)]">
                <span>LAMT Live</span>
                <span>now</span>
              </div>
              <p className="mt-1 text-sm font-extrabold text-[var(--color-text)]">{previewTitle}</p>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] line-clamp-2">
                {body.trim() || "Notification body preview will appear here..."}
              </p>
            </div>
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer text-sm font-bold text-[var(--color-text)]">
            <input
              type="checkbox"
              checked={notifyOnPost}
              onChange={(event) => {
                setNotifyOnPost(event.target.checked);
                setConfirmArm(false);
              }}
              className="h-4 w-4 accent-[#FFD100]"
            />
            Send Web Push Notification ({studentPushSubscribers} device{studentPushSubscribers === 1 ? "" : "s"})
          </label>

          {error && <p className="text-sm font-bold text-[#B33A2B]">{error}</p>}
          {broadcastFeedback && (
            <p className="text-sm font-extrabold text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
              {broadcastFeedback}
            </p>
          )}

          {confirmArm && notifyOnPost ? (
            <div className="flex flex-wrap items-center gap-3 border-2 border-[var(--ucla-gold)] bg-[var(--ucla-gold)]/15 p-3">
              <span className="text-xs sm:text-sm font-extrabold text-[var(--color-text)]">
                Confirm live push to {studentPushSubscribers} device{studentPushSubscribers === 1 ? "" : "s"}?
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={addUpdate}
                  disabled={!body.trim() || pending}
                  className="btn-gold !min-h-[44px] text-xs disabled:opacity-40"
                >
                  {pending ? "Sending..." : "Confirm Broadcast"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmArm(false)}
                  disabled={pending}
                  className="btn-outline !min-h-[44px] text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : notifyOnPost ? (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onMouseDown={startHoldBroadcast}
                onMouseUp={cancelHoldBroadcast}
                onMouseLeave={cancelHoldBroadcast}
                onTouchStart={startHoldBroadcast}
                onTouchEnd={cancelHoldBroadcast}
                onClick={addUpdate}
                disabled={!body.trim() || pending}
                className="relative overflow-hidden btn-filled justify-self-start disabled:opacity-40 select-none"
              >
                {holdProgress > 0 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 bg-[#FFD100]/45"
                    style={{ width: `${holdProgress}%` }}
                  />
                )}
                <span className="relative z-10">
                  {pending ? "Sending..." : holdProgress > 0 ? "Hold to Send..." : "Hold or Click to Broadcast"}
                </span>
              </button>
              <span className="text-xs text-[var(--color-text-muted)]">
                Press &amp; hold (0.8s) or double-click confirm
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={addUpdate}
              disabled={!body.trim() || pending}
              className="btn-filled justify-self-start disabled:opacity-40"
            >
              {pending ? "Posting..." : "Post Silent Update"}
            </button>
          )}
        </fieldset>
      </section>

      <section className="border-t-2 border-[var(--color-border)] pt-5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-xl font-extrabold text-[var(--color-text)]">Posted Updates</h2>
          <span className="font-bold text-[var(--color-text-muted)]">{updates.length}</span>
        </div>
        {updates.length === 0 ? (
          <p className="py-10 text-center text-[var(--color-text-muted)]">No updates posted yet.</p>
        ) : (
          updates.map((update) => (
            <article key={update.id} className="border-b-2 border-[var(--color-divider)] py-5 last:border-b-0">
              {editingId === update.id ? (
                <div className="grid gap-3">
                  <input className="lamt-input" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder="Title (optional)" />
                  <textarea className="lamt-textarea" value={editBody} onChange={(e) => setEditBody(e.target.value)} placeholder="Update text..." />
                  <label className="flex items-center gap-2.5 cursor-pointer text-sm font-bold text-[var(--color-text)]">
                    <input
                      type="checkbox"
                      checked={notifyOnEdit}
                      onChange={(e) => setNotifyOnEdit(e.target.checked)}
                      className="h-4 w-4 accent-[#FFD100]"
                    />
                    Send push notification for this edit
                  </label>
                  <div className="flex flex-wrap gap-3">
                    <button type="button" onClick={() => saveEdit(update.id)} disabled={!editBody.trim() || editPending} className="btn-filled disabled:opacity-40">
                      {editPending ? "Saving..." : "Save Changes"}
                    </button>
                    <button type="button" onClick={cancelEdit} className="btn-outline">Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-[var(--color-text-muted)]">{update.timestamp}</p>
                    {update.title && <h3 className="mt-2 font-extrabold text-[var(--color-text)]">{update.title}</h3>}
                    <p className="mt-2 text-[var(--color-text-secondary)] whitespace-pre-line">{update.body}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => startEdit(update)} className="px-3 py-3 min-h-[2.75rem] font-extrabold text-[var(--color-text)] hover:bg-[var(--color-divider)]">
                      Edit
                    </button>
                    <button type="button" onClick={() => removeUpdate(update)} className="px-3 py-3 min-h-[2.75rem] font-extrabold text-[#B33A2B] hover:bg-[#B33A2B] hover:text-white">
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  );
}

interface ScheduleForm {
  event: string;
  location: string;
  originalStart: string;
  originalEnd: string;
  modifiedStart: string;
  modifiedEnd: string;
  note: string;
}

type ScheduleEditorState =
  | { mode: 'closed' }
  | { mode: 'edit'; id: number }
  | { mode: 'create' };

const EMPTY_FORM: ScheduleForm = {
  event: '',
  location: '',
  originalStart: '',
  originalEnd: '',
  modifiedStart: '',
  modifiedEnd: '',
  note: '',
};

function toTimeInputValue(value: string): string {
  const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) return '';
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? '0');
  const period = match[3]?.toUpperCase();
  if (minutes < 0 || minutes > 59) return '';
  if (period) {
    if (hours < 1 || hours > 12) return '';
    if (period === 'PM' && hours !== 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
  } else if (hours < 0 || hours > 23) {
    return '';
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function fromTimeInputValue(value: string): string {
  const match = value.trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) return value.trim();
  const hours24 = Number(match[1]);
  const minutes = match[2];
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${minutes} ${period}`;
}

function openTimePicker(event: React.MouseEvent<HTMLInputElement>) {
  try {
    event.currentTarget.showPicker?.();
  } catch {}
}

function formFromItem(item: ScheduleItem): ScheduleForm {
  const origStart = item.originalTime || item.time;
  const origEnd = item.originalEnd || item.end;
  const modified = Boolean(item.originalTime || item.originalEnd);
  return {
    event: item.event,
    location: item.location,
    originalStart: toTimeInputValue(origStart),
    originalEnd: toTimeInputValue(origEnd),
    modifiedStart: modified && item.time !== origStart ? toTimeInputValue(item.time) : '',
    modifiedEnd: modified && item.end !== origEnd ? toTimeInputValue(item.end) : '',
    note: item.adjustmentReason || '',
  };
}

// Returns null when valid, or a user-facing message.
function validateForm(form: ScheduleForm, mode: 'create' | 'edit'): string | null {
  if (!form.event.trim()) return 'Event is required.';
  if (!form.location.trim()) return 'Location is required.';
  if (!form.originalStart.trim() || !form.originalEnd.trim()) {
    return mode === 'create' ? 'Start and end times are required.' : 'Original start and end are required.';
  }
  return null;
}

function formToPayload(form: ScheduleForm): {
  time: string;
  end: string;
  event: string;
  location: string;
  originalTime?: string;
  originalEnd?: string;
  adjustmentReason?: string;
} {
  const origStart = fromTimeInputValue(form.originalStart);
  const origEnd = fromTimeInputValue(form.originalEnd);
  const modStart = form.modifiedStart.trim() ? fromTimeInputValue(form.modifiedStart) : '';
  const modEnd = form.modifiedEnd.trim() ? fromTimeInputValue(form.modifiedEnd) : '';
  const time = modStart || origStart;
  const end = modEnd || origEnd;
  const isModified = time !== origStart || end !== origEnd;
  return {
    event: form.event.trim(),
    location: form.location.trim(),
    time,
    end,
    originalTime: isModified ? origStart : '',
    originalEnd: isModified ? origEnd : '',
    adjustmentReason: form.note.trim(),
  };
}

function ScheduleTab({ schedule, onSave, onDelete, onAdd, onReorder, onCascade }: {
  schedule: ScheduleItem[];
  onSave: (id: number, payload: ReturnType<typeof formToPayload> & { notify?: boolean }) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onAdd: (payload: ReturnType<typeof formToPayload>) => Promise<void>;
  onReorder: (order: { id: number; position: number }[]) => Promise<void>;
  onCascade: (payload: { startId: number; offsetMinutes: number; reason?: string; publishUpdate?: boolean; sendPush?: boolean }) => Promise<void>;
}) {
  const [editor, setEditor] = useState<ScheduleEditorState>({ mode: 'closed' });
  const [form, setForm] = useState<ScheduleForm>(EMPTY_FORM);
  const [notifyChange, setNotifyChange] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<number>>(new Set());

  // Cascade delay state
  const [cascadeStartId, setCascadeStartId] = useState<number>(0);
  const [cascadeMinutes, setCascadeMinutes] = useState<number>(15);
  const [cascadeReason, setCascadeReason] = useState("");
  const [cascadePublish, setCascadePublish] = useState(true);
  const [cascadePush, setCascadePush] = useState(true);
  const [cascadeBusy, setCascadeBusy] = useState(false);
  const [cascadeStatus, setCascadeStatus] = useState<string | null>(null);

  useEffect(() => {
    if (schedule.length > 0 && !schedule.some((s) => s.id === cascadeStartId)) {
      setCascadeStartId(schedule[0].id);
    }
  }, [schedule, cascadeStartId]);

  async function applyCascadeDelay() {
    if (!cascadeStartId || cascadeMinutes <= 0) return;
    setCascadeBusy(true);
    setError(null);
    setCascadeStatus(null);
    try {
      await onCascade({
        startId: cascadeStartId,
        offsetMinutes: cascadeMinutes,
        reason: cascadeReason.trim() || undefined,
        publishUpdate: cascadePublish,
        sendPush: cascadePublish && cascadePush,
      });
      setCascadeReason("");
      setCascadeStatus(`Shifted schedule +${cascadeMinutes}m cleanly.`);
      window.setTimeout(() => setCascadeStatus(null), 4000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not cascade schedule.");
    } finally {
      setCascadeBusy(false);
    }
  }

  const editingItem = editor.mode === 'edit'
    ? schedule.find((item) => item.id === editor.id) || null
    : null;

  function openEdit(item: ScheduleItem) {
    setForm(formFromItem(item));
    setNotifyChange(false);
    setEditor({ mode: 'edit', id: item.id });
    setError(null);
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setNotifyChange(false);
    setEditor({ mode: 'create' });
    setError(null);
  }

  function closeEditor() {
    if (saving) return;
    setEditor({ mode: 'closed' });
    setError(null);
  }

  function requestClose() {
    const dirty = editor.mode === 'create'
      ? Object.values(form).some((v) => v.trim() !== '')
      : editingItem
        ? JSON.stringify(form) !== JSON.stringify(formFromItem(editingItem))
        : false;
    if (dirty && !window.confirm('Discard unsaved changes to this row?')) return;
    closeEditor();
  }

  function update(field: keyof ScheduleForm, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setError(null);
  }

  async function submit() {
    if (editor.mode === 'closed') return;
    const validation = validateForm(form, editor.mode);
    if (validation) {
      setError(validation);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = formToPayload(
        editor.mode === 'create' ? { ...form, modifiedStart: '', modifiedEnd: '' } : form,
      );
      if (editor.mode === 'create') await onAdd(payload);
      else await onSave(editor.id, { ...payload, notify: notifyChange });
      setEditor({ mode: 'closed' });
      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setSaving(false);
    }
  }

  async function removeRow(id: number) {
    if (!window.confirm('Delete this schedule row? This cannot be undone.')) return;
    setPendingIds((prev) => new Set(prev).add(id));
    try {
      await onDelete(id);
      if (editor.mode === 'edit' && editor.id === id) setEditor({ mode: 'closed' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  async function move(id: number, direction: -1 | 1) {
    const idx = schedule.findIndex((item) => item.id === id);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= schedule.length) return;
    const a = schedule[idx];
    const b = schedule[target];
    setPendingIds((prev) => new Set(prev).add(id));
    try {
      await onReorder([
        { id: b.id, position: a.position ?? 0 },
        { id: a.id, position: b.position ?? 0 },
      ]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  const isOpen = editor.mode !== 'closed';

  return (
    <section className="border-t-2 border-[var(--color-border)] pt-5">
      <h2 className="text-xl font-extrabold text-[var(--color-text)]">Schedule</h2>
      <p className="mt-4 text-[var(--color-text-muted)]">
        Changes sync to the /live page within 30 seconds. Add a modified time to strike through the
        original on the public schedule.
      </p>

      {schedule.length > 0 && (
        <div className="mt-5 border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-4 grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-[var(--color-text)]">
              Cascade Delay
            </h3>
            {cascadeStatus && (
              <span className="text-xs font-extrabold text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                {cascadeStatus}
              </span>
            )}
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
            <label className="grid gap-1">
              <span className="text-xs font-bold text-[var(--color-text-muted)]">Start shifting from block</span>
              <select
                className="lamt-input"
                value={cascadeStartId}
                onChange={(e) => setCascadeStartId(Number(e.target.value))}
              >
                {schedule.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.time} — {item.event}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[5, 10, 15, 30].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setCascadeMinutes(mins)}
                  className={`min-h-[44px] border-2 px-3 text-xs font-extrabold tabular-nums ${
                    cascadeMinutes === mins
                      ? "border-[var(--ucla-blue)] bg-[var(--ucla-blue)] text-white dark:border-[var(--ucla-gold)] dark:bg-[var(--ucla-gold)] dark:text-[#000000]"
                      : "border-[var(--color-border)] text-[var(--color-text)] hover:border-[var(--ucla-gold)]"
                  }`}
                >
                  +{mins}m
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-center">
            <input
              className="lamt-input"
              value={cascadeReason}
              onChange={(e) => setCascadeReason(e.target.value)}
              placeholder="Optional note (e.g. Bus arrival delay)"
            />
            <button
              type="button"
              onClick={applyCascadeDelay}
              disabled={cascadeBusy || !cascadeStartId}
              className="btn-gold !min-h-[44px] disabled:opacity-40"
            >
              {cascadeBusy ? "Shifting..." : `Shift +${cascadeMinutes}m`}
            </button>
          </div>
          <div className="flex flex-wrap gap-5 text-xs font-bold text-[var(--color-text)]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={cascadePublish}
                onChange={(e) => setCascadePublish(e.target.checked)}
                className="h-4 w-4 accent-[#FFD100]"
              />
              Publish Update announcement
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={cascadePush}
                disabled={!cascadePublish}
                onChange={(e) => setCascadePush(e.target.checked)}
                className="h-4 w-4 accent-[#FFD100]"
              />
              Send Web Push alert
            </label>
          </div>
        </div>
      )}

      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[42rem] border-collapse text-left">
          <thead>
            <tr className="border-b-2 border-[var(--color-border-strong)]">
              <th className="label-caps w-10 py-3 pr-2 text-[var(--color-text-muted)]">#</th>
              <th className="label-caps py-3 pr-4 text-[var(--color-text-muted)]">Event</th>
              <th className="label-caps py-3 pr-4 text-[var(--color-text-muted)]">Time</th>
              <th className="label-caps py-3 pr-4 text-[var(--color-text-muted)]">Location</th>
              <th className="label-caps w-[9.5rem] py-3 text-right text-[var(--color-text-muted)]">Actions</th>
            </tr>
          </thead>
          <tbody>
            {schedule.map((item, index) => {
              const isModified = Boolean(item.originalTime || item.originalEnd);
              const busy = pendingIds.has(item.id);
              return (
                <tr
                  key={item.id}
                  className="cursor-pointer border-b border-[var(--color-divider)] align-top transition-colors hover:bg-[var(--color-surface-2)]"
                  onClick={() => openEdit(item)}
                >
                  <td className="py-4 pr-2 font-mono text-sm text-[var(--color-text-muted)]">{index + 1}</td>
                  <td className="py-4 pr-4">
                    <span className="font-extrabold text-[var(--color-text)]">{item.event}</span>
                    {isModified && (
                      <span className="ml-2 inline-block border border-[var(--ucla-gold-dark)] px-1.5 py-0.5 align-middle text-[0.625rem] font-extrabold uppercase tracking-[0.08em] text-[var(--ucla-gold-dark)]">
                        Modified
                      </span>
                    )}
                  </td>
                  <td className="py-4 pr-4 tabular-nums">
                    {isModified && (
                      <span className="block text-sm text-[var(--color-text-muted)] line-through">
                        {item.originalTime || item.time} – {item.originalEnd || item.end}
                      </span>
                    )}
                    <span className="block font-bold text-[var(--color-text)]">
                      {item.time} – {item.end}
                    </span>
                  </td>
                  <td className="py-4 pr-4 text-[var(--color-text-secondary)]">{item.location}</td>
                  <td className="py-4 text-right">
                    <div className="flex items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => move(item.id, -1)}
                        disabled={index === 0 || busy}
                        aria-label={`Move ${item.event} up`}
                        className="min-h-[2.25rem] min-w-[2.25rem] px-2 font-extrabold text-[var(--color-text)] hover:bg-[var(--color-divider)] disabled:opacity-30"
                      >
                        ▲
                      </button>
                      <button
                        type="button"
                        onClick={() => move(item.id, 1)}
                        disabled={index === schedule.length - 1 || busy}
                        aria-label={`Move ${item.event} down`}
                        className="min-h-[2.25rem] min-w-[2.25rem] px-2 font-extrabold text-[var(--color-text)] hover:bg-[var(--color-divider)] disabled:opacity-30"
                      >
                        ▼
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        disabled={busy}
                        aria-label={`Edit ${item.event}`}
                        className="min-h-[2.25rem] min-w-[2.25rem] px-2 font-extrabold text-[var(--color-text)] hover:bg-[var(--color-divider)] disabled:opacity-30"
                      >
                        ⋯
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {schedule.length === 0 && (
              <tr>
                <td colSpan={5} className="py-6 text-[var(--color-text-muted)]">
                  No schedule rows yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <button type="button" onClick={openCreate} className="btn-outline mt-5">
        Add Row
      </button>

      {error && !isOpen && <p className="mt-3 text-sm font-bold text-[#B33A2B]">{error}</p>}

      {isOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editor.mode === 'create' ? 'Add schedule row' : 'Edit schedule row'}
          onClick={requestClose}
          onKeyDown={(event) => { if (event.key === 'Escape') requestClose(); }}
          tabIndex={-1}
        >
          <div
            className="my-auto w-full max-w-lg border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-6 text-[var(--color-text)]"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-lg font-extrabold">
              {editor.mode === 'create' ? 'Add schedule row' : form.event || 'Schedule row'}
            </h3>

            <div className="mt-5 grid gap-4">
              <label className="grid gap-2">
                <span className="label-caps">Event</span>
                <input
                  className="lamt-input"
                  value={form.event}
                  onChange={(event) => update('event', event.target.value)}
                  placeholder="e.g. Opening Ceremony"
                  autoFocus
                />
              </label>
              <label className="grid gap-2">
                <span className="label-caps">Location</span>
                <input
                  className="lamt-input"
                  value={form.location}
                  onChange={(event) => update('location', event.target.value)}
                  placeholder="e.g. Dodd 121"
                />
              </label>

              <div className="grid gap-4 border-t border-[var(--color-divider)] pt-4">
                <p className="label-caps !text-[var(--color-text-muted)]">Time</p>
                <FieldGroup className="flex-row gap-3">
                  <Field>
                    <FieldLabel htmlFor="schedule-original-start">
                      {editor.mode === 'edit' ? 'Original Start' : 'Start'}
                    </FieldLabel>
                    <Input
                      type="time"
                      id="schedule-original-start"
                      value={form.originalStart}
                      onClick={openTimePicker}
                      onChange={(event) => update('originalStart', event.target.value)}
                      className="appearance-none bg-[var(--color-surface)] [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="schedule-original-end">
                      {editor.mode === 'edit' ? 'Original End' : 'End'}
                    </FieldLabel>
                    <Input
                      type="time"
                      id="schedule-original-end"
                      value={form.originalEnd}
                      onClick={openTimePicker}
                      onChange={(event) => update('originalEnd', event.target.value)}
                      className="appearance-none bg-[var(--color-surface)] [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
                    />
                  </Field>
                </FieldGroup>

                {editor.mode === 'edit' && (
                  <>
                    <div className="grid gap-2 border-l-4 border-[var(--ucla-gold)] pl-3">
                      <FieldGroup className="flex-row gap-3">
                        <Field>
                          <FieldLabel htmlFor="schedule-modified-start">Modified Start</FieldLabel>
                          <Input
                            type="time"
                            id="schedule-modified-start"
                            value={form.modifiedStart}
                            onClick={openTimePicker}
                            onChange={(event) => update('modifiedStart', event.target.value)}
                            className="appearance-none bg-[var(--color-surface)] [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="schedule-modified-end">Modified End</FieldLabel>
                          <Input
                            type="time"
                            id="schedule-modified-end"
                            value={form.modifiedEnd}
                            onClick={openTimePicker}
                            onChange={(event) => update('modifiedEnd', event.target.value)}
                            className="appearance-none bg-[var(--color-surface)] [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
                          />
                        </Field>
                      </FieldGroup>
                      {(form.modifiedStart || form.modifiedEnd) && (
                        <button
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({ ...prev, modifiedStart: '', modifiedEnd: '' }));
                            setError(null);
                          }}
                          className="justify-self-start text-xs font-extrabold text-[var(--color-text-muted)] underline hover:text-[var(--color-text)]"
                        >
                          Clear modified times
                        </button>
                      )}
                    </div>
                    <p className="text-sm text-[var(--color-text-muted)]">
                      Leave a modified time blank to keep the original start or end.
                    </p>
                  </>
                )}
              </div>

              <label className="grid gap-2">
                <span className="label-caps">Note (optional)</span>
                <input
                  className="lamt-input"
                  value={form.note}
                  onChange={(event) => update('note', event.target.value)}
                  placeholder="e.g. Running 15 minutes behind"
                />
              </label>

              {editor.mode === 'edit' && (
                <label className="flex items-center gap-2.5 cursor-pointer text-sm font-bold text-[var(--color-text)]">
                  <input
                    type="checkbox"
                    checked={notifyChange}
                    onChange={(event) => setNotifyChange(event.target.checked)}
                    className="h-4 w-4 accent-[#FFD100]"
                  />
                  Send push notification about this schedule update
                </label>
              )}
            </div>

            {error && <p className="mt-4 text-sm font-bold text-[#B33A2B]">{error}</p>}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t-2 border-[var(--color-divider)] pt-4">
              {editor.mode === 'edit' ? (
                <button
                  type="button"
                  onClick={() => { if (editor.mode === 'edit') removeRow(editor.id); }}
                  disabled={saving || (editor.mode === 'edit' && pendingIds.has(editor.id))}
                  className="btn-danger disabled:opacity-40"
                >
                  Delete
                </button>
              ) : <span />}
              <div className="flex gap-3">
                <button type="button" onClick={requestClose} disabled={saving} className="btn-outline disabled:opacity-40">
                  Cancel
                </button>
                <button type="button" onClick={submit} disabled={saving} className="btn-filled disabled:opacity-40">
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}

interface ServerSubscriber {
  id: number;
  email: string;
  consent_at: string;
  unsubscribed_at: string | null;
  unsubscribe_url?: string;
}

function SubscribersTab({ subscribers, onExport, onDelete }: {
  subscribers: ServerSubscriber[];
  onExport: (emails: string[]) => void;
  onDelete: (id: number) => Promise<void>;
}) {
  const active = subscribers.filter((subscriber) => !subscriber.unsubscribed_at);
  const unsubscribed = subscribers.filter((subscriber) => subscriber.unsubscribed_at);
  const [copied, setCopied] = useState(false);
  const [filter, setFilter] = useState<"all" | "active" | "unsubscribed">("active");

  const filtered = filter === "active" ? active : filter === "unsubscribed" ? unsubscribed : subscribers;

  async function copyEmails() {
    try {
      await navigator.clipboard.writeText(filtered.map((subscriber) => subscriber.email).join(", "));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {}
  }

  async function removeSubscriber(subscriber: ServerSubscriber) {
    if (!window.confirm(`Delete ${subscriber.email}? This cannot be undone.`)) return;
    try {
      await onDelete(subscriber.id);
    } catch {}
  }

  function mailtoEmails() {
    const emails = filtered.map((subscriber) => encodeURIComponent(subscriber.email)).join(",");
    if (emails) window.location.href = `mailto:${emails}?subject=LAMT Tournament Update&body=`;
  }

  function exportEmails() {
    onExport(filtered.map((subscriber) => subscriber.email));
  }

  function formatDate(iso: string) {
    return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  return (
    <section className="border-t-2 border-[var(--color-border)] pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="text-xl font-extrabold text-[var(--color-text)]">Subscribers</h2>
        <span className="font-bold text-[var(--color-text-muted)]">
          {active.length} active / {unsubscribed.length} unsubscribed / {subscribers.length} total
        </span>
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" onClick={mailtoEmails} disabled={active.length === 0} className="btn-filled disabled:opacity-40">
          Email All {active.length} Active
        </button>
        <button type="button" onClick={copyEmails} disabled={filtered.length === 0} className="btn-outline disabled:opacity-40">
          {copied ? "Copied!" : `Copy ${filtered.length}`}
        </button>
        <button type="button" onClick={exportEmails} disabled={filtered.length === 0} className="btn-outline disabled:opacity-40">
          Export TXT
        </button>
        <div className="inline-flex flex-wrap items-stretch divide-x divide-[var(--color-divider)] border border-[var(--color-divider)] bg-[var(--color-surface)]">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`inline-flex min-h-[2.75rem] items-center justify-center border-b-2 px-4 text-sm font-extrabold transition-colors ${filter === "all" ? "border-[var(--ucla-gold)] text-[var(--color-text)]" : "border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setFilter("active")}
            className={`inline-flex min-h-[2.75rem] items-center justify-center border-b-2 px-4 text-sm font-extrabold transition-colors ${filter === "active" ? "border-[var(--ucla-gold)] text-[var(--color-text)]" : "border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}
          >
            Active ({active.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter("unsubscribed")}
            className={`inline-flex min-h-[2.75rem] items-center justify-center border-b-2 px-4 text-sm font-extrabold transition-colors ${filter === "unsubscribed" ? "border-[var(--ucla-gold)] text-[var(--color-text)]" : "border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}
          >
            Unsubscribed ({unsubscribed.length})
          </button>
        </div>
      </div>
      {subscribers.length === 0 ? (
        <p className="mt-6 py-10 text-center text-[var(--color-text-muted)]">No subscribers yet.</p>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="lamt-table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Signed Up</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[var(--color-text-muted)]">
                    No {filter} subscribers.
                  </td>
                </tr>
              )}
              {filtered.map((subscriber) => (
                <tr key={subscriber.id}>
                  <td className="font-bold text-[var(--color-text)]">{subscriber.email}</td>
                  <td className="text-[var(--color-text-secondary)]">{formatDate(subscriber.consent_at)}</td>
                  <td>
                    {subscriber.unsubscribed_at ? (
                      <span className="text-sm font-extrabold uppercase text-[var(--color-text-muted)]">Unsubscribed</span>
                    ) : (
                      <span className="text-sm font-extrabold uppercase text-[var(--ucla-gold-dark)]">Active</span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => removeSubscriber(subscriber)}
                      aria-label={`Delete ${subscriber.email}`}
                      title="Delete"
                      className="btn-danger btn-danger-square"
                    >
                      <TrashIcon width={18} height={18} className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function toLocalInput(iso: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tz).toISOString().slice(0, 16);
}

function toISO(local: string) {
  if (!local) return "";
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

function SettingsTab({
  telemetry,
  onReload,
}: {
  telemetry: AdminTelemetry | null;
  onReload: () => Promise<void>;
}) {
  const [siteMode, setSiteMode] = useState<SiteMode>("offseason");
  const [tournamentMode, setTournamentMode] = useState<TournamentMode>("OFFSEASON");
  const [eventName, setEventName] = useState("LAMT");
  const [targetTimestamp, setTargetTimestamp] = useState("");
  const [offseasonSubtitle, setOffseasonSubtitle] = useState("");
  const [reminderDaysText, setReminderDaysText] = useState("30, 14, 7, 2");
  const [showArrivalPrompt, setShowArrivalPrompt] = useState(false);
  const [pendingMode, setPendingMode] = useState<TournamentMode | null>(null);
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.getSettings(), api.getLiveState().catch(() => null)])
      .then(([{ settings }, live]) => {
        const parsed = parseSiteSettings(settings);
        setSiteMode(parsed.siteMode);
        setTournamentMode(live?.siteConfig?.mode ?? siteModeToTournamentMode(parsed.siteMode));
        if (live?.siteConfig) {
          setEventName(live.siteConfig.eventName || "LAMT");
          setTargetTimestamp(live.siteConfig.targetTimestamp || "");
          setOffseasonSubtitle(live.siteConfig.offseasonSubtitle || "");
          setShowArrivalPrompt(Boolean(live.siteConfig.showArrivalPrompt));
          const days = (live.siteConfig as { reminderDays?: number[] }).reminderDays;
          if (Array.isArray(days) && days.length > 0) {
            setReminderDaysText(days.join(", "));
          }
        }
        setCompetitions(
          parsed.competitions.map((comp) => ({
            ...comp,
            date: comp.date ? toLocalInput(comp.date) : "",
          })),
        );
        setDirty(false);
      })
      .catch(() => {});
  }, []);

  async function confirmSwitchMode(nextMode: TournamentMode) {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await api.updateSiteConfig({
        mode: nextMode,
        eventName: eventName.trim() || "LAMT",
        targetTimestamp: targetTimestamp.trim(),
        offseasonSubtitle: offseasonSubtitle.trim(),
      });
      setTournamentMode(res.siteConfig.mode);
      setSiteMode(tournamentModeToSiteMode(res.siteConfig.mode));
      setPendingMode(null);
      window.dispatchEvent(new Event("lamt:settings-updated"));
      await onReload();
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not switch tournament mode.");
    } finally {
      setSaving(false);
    }
  }

  function updateCompetition(id: string, patch: Partial<Competition>) {
    setCompetitions((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    setDirty(true);
    setSaved(false);
  }

  function addCompetition() {
    const newComp: Competition = {
      id: `comp-${Date.now()}`,
      name: "",
      subtitle: "",
      date: "",
      showOnHome: true,
      registerEnabled: false,
      registerUrl: "",
      archived: false,
    };
    setCompetitions((prev) => [...prev, newComp]);
    setDirty(true);
    setSaved(false);
  }

  function moveActiveCompetition(id: string, dir: -1 | 1) {
    setCompetitions((prev) => {
      const activeIndices = prev
        .map((c, idx) => (!c.archived ? idx : -1))
        .filter((idx) => idx !== -1);
      const pos = activeIndices.findIndex((idx) => prev[idx].id === id);
      if (pos === -1) return prev;
      const targetPos = pos + dir;
      if (targetPos < 0 || targetPos >= activeIndices.length) return prev;
      const next = [...prev];
      const fromIdx = activeIndices[pos];
      const toIdx = activeIndices[targetPos];
      [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
      return next;
    });
    setDirty(true);
    setSaved(false);
  }

  function removeCompetition(id: string) {
    setCompetitions((prev) => prev.filter((c) => c.id !== id));
    setDirty(true);
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const serialized: Competition[] = competitions.map((c) => ({
        ...c,
        name: c.name.trim(),
        subtitle: c.subtitle.trim(),
        date: toISO(c.date),
        registerUrl: c.registerUrl.trim(),
      }));
      await Promise.all([
        api.updateSettings({
          site_mode: siteMode,
          competitions: JSON.stringify(serialized),
        }),
        api.updateSiteConfig({
          mode: tournamentMode,
          eventName: eventName.trim() || "LAMT",
          targetTimestamp: targetTimestamp.trim(),
          offseasonSubtitle: offseasonSubtitle.trim(),
          showArrivalPrompt,
          reminderDays: reminderDaysText
            .split(",")
            .map((v) => Math.floor(Number(v.trim())))
            .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365),
        }),
      ]);
      window.dispatchEvent(new Event("lamt:settings-updated"));
      await onReload();
      setDirty(false);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  const activeComps = competitions.filter((c) => !c.archived);
  const archivedComps = competitions.filter((c) => c.archived);

  const modeCards: { mode: TournamentMode; label: string; desc: string }[] = [
    {
      mode: "OFFSEASON",
      label: "Offseason",
      desc: "Public app shows Offseason pre-launch shell. Hides countdowns on / and Tournament Day header link.",
    },
    {
      mode: "PRE_LAUNCH",
      label: "Pre-Launch / Countdown",
      desc: "Shows countdown timers on / and pre-download banner. /live shows countdown + alert checklist.",
    },
    {
      mode: "LIVE_DAY",
      label: "Tournament Day (Live)",
      desc: "Activates 4-tab live schedule, room updates, campus guide, and live Help Desk across /live.",
    },
    {
      mode: "POST_EVENT",
      label: "Post-Event",
      desc: "Switches /live to Post-Event conclusion summary and closes live Help Desk chat.",
    },
  ];

  return (
    <section className="border-t-2 border-[var(--color-border)] pt-5">
      <h2 className="text-xl font-extrabold text-[var(--color-text)]">Control & Settings</h2>
      <p className="mt-3 text-sm text-[var(--color-text-muted)]">
        Switch public tournament mode, review live PWA telemetry, and manage competitions.
      </p>

      {telemetry && (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Live Subscribers
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
              {telemetry.studentPushSubscribers}
            </p>
          </div>
          <div className="border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Staff Devices
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-[var(--color-text)]">
              {telemetry.adminPushSubscribers}
            </p>
          </div>
          <div className="border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Help Desk Open
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-[var(--color-text)]">
              {telemetry.openTickets}
            </p>
          </div>
          <div className="border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Active Mode
            </p>
            <p className="mt-1.5 text-sm font-extrabold uppercase tracking-wider text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
              {tournamentMode}
            </p>
          </div>
        </div>
      )}

      <div className="mt-6 grid gap-6">
        <fieldset>
          <legend className="label-caps mb-2 block">Tournament Mode Switcher</legend>
          <div className="grid gap-3 md:grid-cols-2">
            {modeCards.map((card) => {
              const selected = tournamentMode === card.mode;
              return (
                <button
                  key={card.mode}
                  type="button"
                  onClick={() => {
                    if (card.mode !== tournamentMode) {
                      setPendingMode(card.mode);
                    }
                  }}
                  className={`flex flex-col items-start gap-1 border-2 p-4 text-left transition-colors ${
                    selected
                      ? "border-[var(--ucla-blue)] bg-[var(--color-surface-2)] dark:border-[var(--ucla-gold)]"
                      : "border-[var(--color-border)] hover:border-[var(--ucla-gold)]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-extrabold text-[var(--color-text)]">{card.label}</span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                        selected
                          ? "bg-[var(--ucla-blue)] text-white dark:bg-[var(--ucla-gold)] dark:text-[#000000]"
                          : "border border-[var(--color-divider)] text-[var(--color-text-muted)]"
                      }`}
                    >
                      {selected ? "Active" : "Switch"}
                    </span>
                  </div>
                  <span className="text-xs leading-relaxed text-[var(--color-text-muted)]">{card.desc}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="grid gap-3 border-t-2 border-[var(--color-border)] pt-5 md:grid-cols-2">
          <label className="grid gap-1 md:col-span-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Automatic Countdown Reminders (Days Before Event)
            </span>
            <input
              className="lamt-input"
              value={reminderDaysText}
              onChange={(event) => {
                setReminderDaysText(event.target.value);
                setDirty(true);
                setSaved(false);
              }}
              placeholder="30, 14, 7, 2"
            />
            <span className="text-[11px] text-[var(--color-text-muted)]">
              Comma-separated days before the target timestamp when subscribed devices automatically receive a Web Push reminder.
            </span>
          </label>
          <label className="grid gap-1 md:col-span-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Active Event Name
            </span>
            <input
              className="lamt-input"
              value={eventName}
              onChange={(e) => {
                setEventName(e.target.value);
                setDirty(true);
                setSaved(false);
              }}
              placeholder="LAMT"
            />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Countdown Target ISO (optional)
            </span>
            <input
              className="lamt-input font-mono text-xs"
              value={targetTimestamp}
              onChange={(e) => {
                setTargetTimestamp(e.target.value);
                setDirty(true);
                setSaved(false);
              }}
              placeholder="Leave blank when dates unpublicized"
            />
          </label>
          <label className="grid gap-1 md:col-span-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
              Offseason Subtitle Copy (optional)
            </span>
            <input
              className="lamt-input"
              value={offseasonSubtitle}
              onChange={(e) => {
                setOffseasonSubtitle(e.target.value);
                setDirty(true);
                setSaved(false);
              }}
              placeholder="Check back when tournament dates are announced..."
            />
          </label>
          <label className="flex items-center gap-2.5 md:col-span-2 cursor-pointer text-sm font-bold text-[var(--color-text)]">
            <input
              type="checkbox"
              checked={showArrivalPrompt}
              onChange={(e) => {
                setShowArrivalPrompt(e.target.checked);
                setDirty(true);
                setSaved(false);
              }}
              className="h-4 w-4 accent-[#FFD100]"
            />
            Show final-week arrival plan prompt on LAMT Live offseason screen
          </label>
        </div>

        {pendingMode && typeof document !== "undefined" && createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm mode switch"
          >
            <div className="w-full max-w-md border-2 border-[var(--ucla-gold)] bg-[var(--color-surface)] p-6">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                Confirm Mode Change
              </p>
              <h3 className="mt-2 text-xl font-extrabold text-[var(--color-text)]">
                Switch public mode to {pendingMode}?
              </h3>
              <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
                This immediately updates /live and navbar visibility across all connected LAMT Live apps.
              </p>
              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setPendingMode(null)}
                  disabled={saving}
                  className="btn-outline"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => confirmSwitchMode(pendingMode)}
                  disabled={saving}
                  className="btn-gold"
                >
                  {saving ? "Switching..." : `Confirm ${pendingMode}`}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

        <div className="border-t-2 border-[var(--color-border)] pt-5 grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-extrabold text-[var(--color-text)]">Competitions</h3>
              <p className="mt-1 text-sm text-[var(--color-text-muted)]">
                Manage dates, visibility on /, per-event registration links, and archive past events.
              </p>
            </div>
            <button type="button" onClick={addCompetition} className="btn-outline">
              + Add Competition
            </button>
          </div>

          {activeComps.length === 0 ? (
            <p className="border-2 border-dashed border-[var(--color-border)] p-5 text-sm text-[var(--color-text-muted)]">
              No active competitions. Click <strong>+ Add Competition</strong> to create one.
            </p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {activeComps.map((comp, idx) => {
                const regReady = comp.registerEnabled && isValidRegisterUrl(comp.registerUrl);
                return (
                  <div key={comp.id} className="min-w-0 border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-4 grid gap-3 content-start">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-divider)] pb-2.5">
                      <div className="min-w-0">
                        <p className="font-extrabold text-[var(--color-text)] truncate">
                          {comp.name.trim() || "Untitled competition"}
                        </p>
                        <p className="text-xs text-[var(--color-text-muted)]">
                          {comp.showOnHome ? "Shown on /" : "Hidden from /"} ·{" "}
                          {regReady
                            ? "Register button active"
                            : comp.registerEnabled
                              ? "Register toggled on (needs valid link)"
                              : "Registration off"}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => moveActiveCompetition(comp.id, -1)}
                          disabled={idx === 0}
                          aria-label="Move up"
                          className="btn-outline h-8 w-8 !min-h-0 !p-0 text-xs disabled:opacity-35"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          onClick={() => moveActiveCompetition(comp.id, 1)}
                          disabled={idx === activeComps.length - 1}
                          aria-label="Move down"
                          className="btn-outline h-8 w-8 !min-h-0 !p-0 text-xs disabled:opacity-35"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCompetition(comp.id, { archived: true, showOnHome: false })}
                          className="btn-outline !min-h-0 h-8 !px-2.5 text-xs"
                        >
                          Archive
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid min-w-0 gap-1">
                        <span className="label-caps">Competition Name</span>
                        <input
                          className="lamt-input min-w-0"
                          value={comp.name}
                          onChange={(e) => updateCompetition(comp.id, { name: e.target.value })}
                          placeholder="e.g. LAMT Gold 2027"
                        />
                      </label>

                      <label className="grid min-w-0 gap-1">
                        <span className="label-caps">Subtitle (optional)</span>
                        <input
                          className="lamt-input min-w-0"
                          value={comp.subtitle}
                          onChange={(e) => updateCompetition(comp.id, { subtitle: e.target.value })}
                          placeholder="e.g. High school · Dickson Court"
                        />
                      </label>

                      <div className="grid min-w-0 gap-1 sm:col-span-2">
                        <span className="label-caps">Date &amp; Time</span>
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            className="lamt-input h-12 flex-1 min-w-0"
                            type="datetime-local"
                            value={comp.date}
                            onChange={(e) => updateCompetition(comp.id, { date: e.target.value })}
                          />
                          {comp.date && (
                            <button
                              type="button"
                              onClick={() => updateCompetition(comp.id, { date: "" })}
                              aria-label={`Clear date for ${comp.name || "competition"}`}
                              title="Clear date"
                              className="btn-danger btn-danger-square btn-danger-square--lg"
                            >
                              <TrashIcon width={18} height={18} className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      <label className="grid min-w-0 gap-1 sm:col-span-2">
                        <span className="label-caps">Registration Link</span>
                        <input
                          className="lamt-input min-w-0"
                          value={comp.registerUrl}
                          onChange={(e) => updateCompetition(comp.id, { registerUrl: e.target.value })}
                          placeholder="https://contestdojo.com/public/..."
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-6 pt-1">
                      <label className="flex items-center gap-2 cursor-pointer text-sm font-bold text-[var(--color-text)]">
                        <input
                          type="checkbox"
                          checked={comp.showOnHome}
                          onChange={(e) => updateCompetition(comp.id, { showOnHome: e.target.checked })}
                          className="h-4 w-4 accent-[#FFD100]"
                        />
                        Show on homepage
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer text-sm font-bold text-[var(--color-text)]">
                        <input
                          type="checkbox"
                          checked={comp.registerEnabled}
                          onChange={(e) => updateCompetition(comp.id, { registerEnabled: e.target.checked })}
                          className="h-4 w-4 accent-[#FFD100]"
                        />
                        Open registration
                      </label>
                    </div>

                    {comp.registerEnabled && !isValidRegisterUrl(comp.registerUrl) && (
                      <p className="text-xs font-bold text-[#B33A2B]">
                        Provide a valid URL (starting with https:// or /) before Register buttons will appear.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {archivedComps.length > 0 && (
            <div className="mt-2 border-t border-[var(--color-divider)] pt-4">
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="flex items-center gap-2 text-sm font-extrabold text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              >
                <span>{showArchived ? "▾" : "▸"}</span>
                <span>Archived competitions ({archivedComps.length})</span>
              </button>

              {showArchived && (
                <div className="mt-3 grid gap-3">
                  {archivedComps.map((comp) => (
                    <div
                      key={comp.id}
                      className="flex flex-wrap items-center justify-between gap-3 border border-[var(--color-border)] bg-[var(--color-surface-2)] px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[var(--color-text)] truncate">
                          {comp.name.trim() || "Untitled competition"}
                        </p>
                        <p className="text-xs text-[var(--color-text-muted)]">
                          {comp.date ? formatCompetitionDate(toISO(comp.date)) : "No date set"}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateCompetition(comp.id, { archived: false, showOnHome: false })}
                          className="btn-outline !min-h-0 h-10 !px-3 text-xs"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => removeCompetition(comp.id)}
                          aria-label={`Delete ${comp.name || "archived competition"}`}
                          title="Delete permanently"
                          className="btn-danger btn-danger-square"
                        >
                          <TrashIcon width={18} height={18} className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {error && <p className="text-sm font-bold text-[#B33A2B]">{error}</p>}
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" onClick={save} disabled={saving} className="btn-filled disabled:opacity-40">
            {saving ? "Saving..." : "Save Settings"}
          </button>
          {dirty && !saving && !saved && (
            <span className="text-sm font-bold text-[var(--color-text-muted)]">Unsaved changes</span>
          )}
          {saved && <span className="text-sm font-bold text-[var(--ucla-gold-dark)]">Saved!</span>}
        </div>
      </div>
    </section>
  );
}

function LiveChatTab({ onQueueCount, currentUserName }: { onQueueCount: (n: number) => void; currentUserName?: string }) {
  const [queue, setQueue] = useState<LiveChatType[]>([]);
  const [active, setActive] = useState<LiveChatType[]>([]);
  const [replyMap, setReplyMap] = useState<Record<number, string>>({});
  const [pendingIds, setPendingIds] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const messageRefs = useRef<Record<number, HTMLDivElement | null>>({});

  async function reload() {
    try {
      const data = await api.getChats();
      setQueue(data.queue);
      setActive(data.active);
      onQueueCount(data.waitingCount);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    }
  }

  useEffect(() => {
    reload();
    const id = window.setInterval(reload, 5_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll each active conversation to its newest message when the message list changes.
  // Keyed on message counts so polling doesn't yank a volunteer out of history they scrolled to.
  const messageKey = active.map((c) => `${c.id}:${c.messages.length}`).join("|");
  useEffect(() => {
    for (const chat of active) {
      const el = messageRefs.current[chat.id];
      if (el) el.scrollTop = el.scrollHeight;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageKey]);

  async function run(id: number, action: () => Promise<void>) {
    setPendingIds((prev) => new Set(prev).add(id));
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Action failed. Try again.");
    } finally {
      setPendingIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
    }
  }

  async function claim(id: number) {
    await api.claimChat(id);
    await reload();
  }

  async function unclaim(id: number) {
    await api.unclaimChat(id);
    await reload();
  }

  async function sendStaff(id: number) {
    const text = (replyMap[id] || "").trim();
    if (!text) return;
    await api.sendStaffMessage(id, text);
    setReplyMap((prev) => ({ ...prev, [id]: "" }));
    await reload();
  }

  async function close(id: number) {
    if (!window.confirm("Close this live chat? The user will be disconnected.")) return;
    await api.closeChat(id);
    await reload();
  }

  function preview(chat: LiveChatType) {
    const last = chat.messages[chat.messages.length - 1];
    if (!last) return "Waiting to start...";
    const prefix = last.sender === "user" ? "" : `${last.staffName || "Staff"}: `;
    return `${prefix}${last.body}`;
  }

  return (
    <section className="admin-live-desk border-t-2 border-[var(--color-border)] pt-5">
      <h2 className="text-xl font-extrabold text-[var(--color-text)]">Live help desk</h2>
      {error && <p className="text-sm font-bold text-[#B33A2B]">{error}</p>}

      <div className="mt-5 grid gap-10">
      <section className="admin-queue-section">
        <div className="admin-panel-heading">
          <h3>Waiting queue</h3>
          <span className="admin-count-chip">{queue.length} in line</span>
        </div>
        {queue.length === 0 ? (
          <div className="admin-empty-state">
            <span aria-hidden="true">✓</span>
            <strong>The queue is clear.</strong>
            <p>New attendee requests will appear here automatically.</p>
          </div>
        ) : (
          queue.map((chat) => (
            <article key={chat.id} className="admin-queue-card">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="admin-queue-card__name"><span>{String(chat.position).padStart(2, "0")}</span>{chat.name}</p>
                  <p className="text-sm text-[var(--color-text-muted)]">{new Date(chat.createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · {preview(chat)}</p>
                </div>
                <button type="button" onClick={() => run(chat.id, () => claim(chat.id))} disabled={pendingIds.has(chat.id)} className="ops-button ops-button--primary disabled:opacity-40">
                  Help This Person
                </button>
              </div>
            </article>
          ))
        )}
      </section>

      <section className="admin-active-section">
        <div className="admin-panel-heading">
          <h3>Active conversations</h3>
          <span className="admin-count-chip">{active.length} open</span>
        </div>
        {active.length === 0 ? (
          <div className="admin-empty-state admin-empty-state--compact">
            <strong>No active conversations.</strong>
          </div>
        ) : (
          active.map((chat) => {
            const isMine = Boolean(currentUserName && chat.claimedBy === currentUserName);
            const handlerLabel = isMine
              ? "Handled by you"
              : chat.claimedBy
                ? `With ${chat.claimedBy}`
                : "Unassigned";
            return (
            <article key={chat.id} className="admin-chat-card">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-extrabold text-[var(--color-text)]">{chat.name}{chat.email ? ` · ${chat.email}` : ""}</p>
                    <span
                      className={`border px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider ${
                        isMine
                          ? "border-[var(--ucla-blue)] bg-[var(--ucla-blue)] text-white"
                          : chat.claimedBy
                            ? "border-[var(--ucla-gold)] bg-[var(--ucla-gold)]/20 text-[var(--color-text)]"
                            : "border-[var(--color-border)] text-[var(--color-text-muted)]"
                      }`}
                    >
                      {handlerLabel}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm text-[var(--color-text-muted)]">Started {new Date(chat.createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isMine && (
                    <button
                      type="button"
                      onClick={() => run(chat.id, () => claim(chat.id))}
                      disabled={pendingIds.has(chat.id)}
                      className="btn-filled !min-h-0 h-9 !px-3 text-xs disabled:opacity-40"
                    >
                      Take Over
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => run(chat.id, () => unclaim(chat.id))}
                    disabled={pendingIds.has(chat.id)}
                    className="btn-outline !min-h-0 h-9 !px-3 text-xs disabled:opacity-40"
                  >
                    Return to Queue
                  </button>
                  <button
                    type="button"
                    onClick={() => run(chat.id, () => close(chat.id))}
                    disabled={pendingIds.has(chat.id)}
                    className="btn-danger !min-h-0 h-9 !px-3 text-xs disabled:opacity-40"
                  >
                    Close
                  </button>
                </div>
              </div>
              <div ref={(el) => { messageRefs.current[chat.id] = el; }} className="admin-chat-log">
                {chat.messages.map((m) => (
                  <div key={m.id} className={`mb-2 flex ${m.sender === "staff" ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[80%] px-3 py-2 text-sm ${m.sender === "staff" ? "bg-[#2774AE] text-white" : "bg-[var(--color-divider)] text-[var(--color-text)]"}`}>
                      <p className="whitespace-pre-line">{m.body}</p>
                      <p className={`mt-1 text-[10px] ${m.sender === "staff" ? "text-white/75" : "text-[var(--color-text-muted)]"}`}>
                        {m.sender === "staff" && `${m.staffName || "Staff"} · `}
                        {new Date(m.createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <form onSubmit={(e) => { e.preventDefault(); run(chat.id, () => sendStaff(chat.id)); }} className="admin-chat-composer">
                <input className="ops-input" value={replyMap[chat.id] || ""} onChange={(e) => setReplyMap((prev) => ({ ...prev, [chat.id]: e.target.value }))} placeholder={isMine || !chat.claimedBy ? "Reply to attendee…" : `Reply (transfers chat to you from ${chat.claimedBy})…`} />
                <button type="submit" disabled={!(replyMap[chat.id] || "").trim() || pendingIds.has(chat.id)} className="ops-button ops-button--primary disabled:opacity-40">Send <span aria-hidden="true">↗</span></button>
              </form>
            </article>
            );
          })
        )}
      </section>
      </div>
    </section>
  );
}

function UsersTab({ users, currentUser, onCreate, onUpdate, onDelete }: {
  users: User[];
  currentUser: { id: number; name: string; role: string } | null;
  onCreate: (name: string) => Promise<void>;
  onUpdate: (id: number, patch: { role?: string; permanent?: boolean }) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editRole, setEditRole] = useState<"off" | "volunteer" | "admin">("volunteer");

  async function createUser() {
    if (!name.trim()) return;
    if (hasProfanity(name)) {
      setError("Profanity is not allowed.");
      return;
    }
    setPendingId(-1);
    setError(null);
    try {
      await onCreate(name.trim());
      setName("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    } finally {
      setPendingId(null);
    }
  }

  async function saveRole(id: number) {
    if (currentUser && currentUser.id === id) {
      setError("You cannot change your own role.");
      return;
    }
    setPendingId(id);
    try {
      await onUpdate(id, { role: editRole });
      setEditingId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the server.");
    } finally {
      setPendingId(null);
    }
  }

  async function handleDelete(id: number, userName: string) {
    if (currentUser && currentUser.id === id) {
      setError("You cannot delete yourself.");
      return;
    }
    if (!window.confirm(`Remove ${userName} from the team? This cannot be undone.`)) return;
    setPendingId(id);
    try {
      await onDelete(id);
    } finally {
      setPendingId(null);
    }
  }

  const admins = users.filter((u) => u.role === "admin");
  const volunteers = users.filter((u) => u.role === "volunteer");
  const off = users.filter((u) => u.role === "off");

  function roleLabel(role: string) {
    return { off: "Inactive", volunteer: "Volunteer", admin: "Admin" }[role] || role;
  }

  function roleColor(role: string) {
    return {
      admin: "text-[#2774AE]",
      volunteer: "text-[#FFD100]",
      off: "text-[var(--color-text-muted)]",
    }[role] || "text-[var(--color-text-secondary)]";
  }

  // Each role gets its own pill shape as well as its own color, so the role is
  // still readable at a glance without relying on color alone.
  function roleBadge(role: string) {
    return role === "admin"
      ? "border-[var(--button-selected-fill)] bg-[var(--button-selected-fill)] text-[var(--button-selected-text)]"
      : role === "volunteer"
        ? "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)]"
        : "border-[var(--color-text-muted)] bg-[var(--color-surface-2)] text-[var(--color-text-secondary)]";
  }

  return (
    <section className="border-t-2 border-[var(--color-border)] pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="text-xl font-extrabold text-[var(--color-text)]">Team</h2>
        <span className="font-bold text-[var(--color-text-muted)]">
          {admins.length} admin / {volunteers.length} volunteer / {off.length} off / {users.length} total
        </span>
      </div>
      <p className="mt-4 text-[var(--color-text-muted)]">
        Add volunteers by name, set their role (Off / Volunteer / Admin), or remove them. Arpit Uppal and Vicky Zhang are permanent — they cannot be deleted or demoted.
      </p>
      {error && <p className="mt-3 text-sm font-bold text-[#B33A2B]">{error}</p>}
      <div className="mt-5 grid gap-4">
        <form
          className="flex items-center gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            createUser();
          }}
        >
          <input
            className="lamt-input flex-1"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Add a volunteer by name…"
          />
          <button type="submit" disabled={!name.trim() || pendingId === -1} className="btn-filled disabled:opacity-40">
            {pendingId === -1 ? "Adding…" : "+ Add"}
          </button>
        </form>
        <div className="overflow-x-auto">
          <table className="lamt-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const isPermanent = user.permanent;
                const isEditing = editingId === user.id;
                return (
                  <tr key={user.id}>
                    <td className="font-bold text-[var(--color-text)]">
                      {user.name}
                      {isPermanent && <span className="ml-2 text-xs font-extrabold text-[var(--ucla-gold-dark)] uppercase tracking-tighter">permanent</span>}
                    </td>
                    <td>
                      {isEditing ? (
                        <select
                          value={editRole}
                          onChange={(event) => setEditRole(event.target.value as "off" | "volunteer" | "admin")}
                          className="lamt-input text-sm"
                          disabled={pendingId === user.id || isPermanent}
                        >
                          <option value="off">Off</option>
                          <option value="volunteer">Volunteer</option>
                          <option value="admin">Admin</option>
                        </select>
                      ) : (
                        <span className={`text-sm font-extrabold capitalize ${roleColor(user.role)}`}>
                          {roleLabel(user.role)}
                        </span>
                      )}
                    </td>
                    <td>
                      {isEditing ? (
                        <div className="flex flex-wrap gap-2">
                          <button type="button" onClick={() => saveRole(user.id)} disabled={pendingId === user.id || isPermanent} className="px-3 py-3 min-h-[2.75rem] font-extrabold text-[var(--color-text)] hover:bg-[var(--color-divider)] disabled:opacity-40">
                            {pendingId === user.id ? "Saving…" : "Save"}
                          </button>
                          <button type="button" onClick={() => setEditingId(null)} className="px-3 py-3 min-h-[2.75rem] font-extrabold text-[var(--color-text-muted)] hover:bg-[var(--color-divider)] disabled:opacity-40">
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {!isPermanent && !(currentUser && currentUser.id === user.id) && (
                            <button type="button" onClick={() => { setEditingId(user.id); setEditRole(user.role); }} className="px-3 py-3 min-h-[2.75rem] font-extrabold text-[var(--color-text)] hover:bg-[var(--color-divider)] disabled:opacity-40">
                              Edit Role
                            </button>
                          )}
                          <button type="button" onClick={() => handleDelete(user.id, user.name)} disabled={pendingId === user.id || isPermanent || Boolean(currentUser && currentUser.id === user.id)} className={`px-3 py-3 min-h-[2.75rem] font-extrabold ${isPermanent || Boolean(currentUser && currentUser.id === user.id) ? "text-[var(--color-text-muted)] opacity-50 cursor-not-allowed" : "text-[#B33A2B] hover:bg-[#B33A2B] hover:text-white disabled:opacity-40"}`}>
                            {pendingId === user.id ? "Removing…" : "Delete"}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {users.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-10 text-center text-[var(--color-text-muted)]">
                    No team members yet. Add Arpit Uppal and Vicky Zhang to get started.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export default function AdminPage() {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<"announcements" | "schedule" | "subscribers" | "livechat" | "settings" | "team">("livechat");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [updates, setUpdates] = useState<Update[]>([]);
  const [schedule, setSchedule] = useState<ScheduleItem[]>([]);
  const [subscribers, setSubscribers] = useState<ServerSubscriber[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [currentUser, setCurrentUser] = useState<{ id: number; name: string; role: string } | null>(null);
  const [queueCount, setQueueCount] = useState(0);
  const [telemetry, setTelemetry] = useState<AdminTelemetry | null>(null);
  const [isTournamentDay, setIsTournamentDay] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Admin Ops PWA & Staff Web Push state
  const [adminInstallPrompt, setAdminInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [adminStandalone, setAdminStandalone] = useState(false);
  const [adminIsIos, setAdminIsIos] = useState(false);
  const [adminPushSupported, setAdminPushSupported] = useState(false);
  const [adminPushSubscribed, setAdminPushSubscribed] = useState(false);
  const [adminPushBusy, setAdminPushBusy] = useState(false);
  const [adminPushNotice, setAdminPushNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      const qs = new URLSearchParams(window.location.search).get("tab");
      if (
        qs === "announcements" ||
        qs === "schedule" ||
        qs === "subscribers" ||
        qs === "livechat" ||
        qs === "settings" ||
        qs === "team"
      ) {
        setTab(qs);
      }
    } catch {}

    const ua = navigator.userAgent || "";
    setAdminIsIos(/iPad|iPhone|iPod/.test(ua));
    const fromPwa = new URLSearchParams(window.location.search).get("source") === "pwa";
    setAdminStandalone(
      fromPwa ||
        window.matchMedia("(display-mode: standalone)").matches ||
        Boolean((navigator as { standalone?: boolean }).standalone),
    );
    const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    setAdminPushSupported(canPush);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw-admin.js", { scope: "/admin", updateViaCache: "none" })
        .then((reg) => {
          reg.update().catch(() => {});
          return reg.pushManager?.getSubscription();
        })
        .then((sub) => {
          if (sub) setAdminPushSubscribed(true);
        })
        .catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setAdminInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setAdminInstallPrompt(null);
      setAdminStandalone(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function installAdminApp() {
    if (!adminInstallPrompt) {
      setAdminPushNotice(
        adminIsIos
          ? "In Safari, tap Share → Add to Home Screen to install LAMT Ops."
          : "In Chrome/Edge, choose Install app from your browser menu to install LAMT Ops.",
      );
      return;
    }
    try {
      await adminInstallPrompt.prompt();
      const choice = await adminInstallPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setAdminInstallPrompt(null);
        setAdminStandalone(true);
      }
    } catch {}
  }

  async function toggleAdminPushAlerts() {
    setAdminPushNotice(null);
    if (!adminPushSupported) {
      setAdminPushNotice("Push alerts require Home Screen install on iOS or a supported desktop/Android browser.");
      return;
    }
    setAdminPushBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/sw-admin.js", { scope: "/admin", updateViaCache: "none" });
      await navigator.serviceWorker.ready;
      if (adminPushSubscribed) {
        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          await api.unsubscribePush(existing.endpoint).catch(() => {});
          await existing.unsubscribe();
        }
        setAdminPushSubscribed(false);
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setAdminPushNotice("Notification permission declined.");
        return;
      }
      const { publicKey } = await api.getPushVapidKey();
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error("Invalid push subscription");
      }
      await api.subscribePush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        role: "admin",
        topic_tournament: true,
        topic_daily: false,
      });
      setAdminPushSubscribed(true);
      await reload();
    } catch (err) {
      setAdminPushNotice(err instanceof Error ? err.message : "Could not enable staff alerts.");
    } finally {
      setAdminPushBusy(false);
    }
  }

  useEffect(() => {
    api
      .getSession()
      .then((data) => {
        if (data.authed && data.user) {
          setAuthed(true);
          setCurrentUser(data.user);
        } else {
          setAuthed(false);
        }
      })
      .catch(() => setAuthed(false))
      .finally(() => setChecking(false));
  }, []);

  const reload = useCallback(async () => {
    try {
      const [nextUpdates, nextSchedule, chats, liveState] = await Promise.all([
        api.getAnnouncements(),
        api.getSchedule(),
        api.getChats(),
        api.getLiveState().catch(() => null),
      ]);
      setUpdates(nextUpdates);
      setSchedule(nextSchedule);
      setQueueCount(chats.waitingCount);
      if (liveState?.siteConfig?.mode) {
        setIsTournamentDay(liveState.siteConfig.mode === "LIVE_DAY");
      }

      if (currentUser?.role === "admin") {
        const [subscriberData, nextTelemetry] = await Promise.all([
          api.getSubscribers(),
          api.getTelemetry().catch(() => null),
        ]);
        setSubscribers(subscriberData.subscribers);
        if (nextTelemetry) setTelemetry(nextTelemetry);
      }

      setLoadError(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setAuthed(false);
        setCurrentUser(null);
        return;
      }
      setLoadError(error instanceof ApiError ? error.message : "Could not reach the server.");
    }
  }, [currentUser]);

  const reloadUsers = useCallback(async () => {
    try {
      const { users: nextUsers } = await api.getUsers();
      setUsers(nextUsers);
    } catch {}
  }, []);

  useEffect(() => {
    if (!authed) return;
    reload();
    if (currentUser?.role === "admin") reloadUsers();
    const id = window.setInterval(() => {
      reload();
      if (currentUser?.role === "admin") reloadUsers();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [authed, currentUser?.role, reload, reloadUsers]);

  function logout() {
    api
      .logout()
      .catch(() => {})
      .finally(() => setAuthed(false));
  }

  if (checking) {
    return (
      <div className="admin-loading">
        <Image src="/LAMTBear.png" alt="" width={72} height={72} priority />
        <span className="admin-loading__pulse" aria-hidden="true" />
        <p>Opening the control room…</p>
      </div>
    );
  }

  if (!authed) return <LoginScreen onLogin={(user) => { setCurrentUser(user); setAuthed(true); }} />;

  const adminTabs: { key: typeof tab; label: string; badge?: number }[] = [
    { key: "livechat", label: "Live help desk", badge: queueCount },
    { key: "announcements", label: "Announcements" },
    { key: "schedule", label: "Schedule" },
    { key: "subscribers", label: "Subscribers" },
    { key: "settings", label: "Settings" },
    { key: "team", label: "Team" },
  ];
  const tabs = currentUser?.role === "admin"
    ? adminTabs
    : adminTabs.filter((item) => item.key === "livechat");

  return (
    <div className="admin-console page-shell pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-12">
      <header className="border-b-2 border-[var(--ucla-gold)] pb-4 pt-3 md:page-hero md:border-b-0 md:pb-0 md:pt-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-[var(--color-text)] md:page-title">
              LAMT Admin
            </h1>
            {currentUser && (
              <p className="mt-0.5 text-xs text-[var(--color-text-muted)] md:mt-2 md:text-sm">
                Signed in as <span className="font-extrabold text-[var(--color-text)]">{currentUser.name}</span> ({currentUser.role})
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!adminStandalone && (
              <>
                <Link href="/live?preview=1" className="hidden md:inline-flex btn-outline">
                  Preview Live
                </Link>
                <Link href="/live?preview=1&pwa=1" className="hidden md:inline-flex btn-outline">
                  Preview PWA
                </Link>
                <button type="button" onClick={installAdminApp} className="btn-outline !px-3 !py-1.5 !text-xs md:!px-5 md:!py-3 md:!text-sm">
                  Install Ops
                </button>
              </>
            )}
            <button
              type="button"
              onClick={toggleAdminPushAlerts}
              disabled={adminPushBusy}
              className={`${adminPushSubscribed ? "btn-gold" : "btn-outline"} !px-3 !py-1.5 !text-xs md:!px-5 md:!py-3 md:!text-sm`}
            >
              {adminPushBusy
                ? "..."
                : adminPushSubscribed
                  ? "Alerts On ✓"
                  : "Enable Alerts"}
            </button>
            <button
              type="button"
              onClick={logout}
              className="btn-danger !px-3 !py-1.5 !text-xs md:!px-5 md:!py-3 md:!text-sm"
            >
              Sign Out
            </button>
          </div>
        </div>
        {adminPushNotice && (
          <p className="mt-2 text-xs font-bold text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
            {adminPushNotice}
          </p>
        )}
        {loadError && <p className="mt-2 text-sm font-bold text-[#B33A2B]">Sync issue: {loadError} (retrying)</p>}
      </header>

      <section className={`admin-workspace ${sidebarOpen ? "" : "admin-workspace--collapsed"}`}>
        <aside className="admin-tool-rail">
          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-expanded={sidebarOpen}
            aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
            className="admin-rail-toggle"
          >
            <span />
            <span />
            <span />
          </button>
        <nav className="admin-tool-nav" aria-label="Admin sections">
          {tabs.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className="admin-tool-tab"
              aria-current={tab === item.key ? "true" : undefined}
            >
              <span>{item.label}</span>
              {(item.badge ?? 0) > 0 && <b>{item.badge}</b>}
            </button>
          ))}
        </nav>
        </aside>
        <div className="admin-workspace__content">

        {tab === "announcements" && (
          <AnnouncementsTab
            updates={updates}
            studentPushSubscribers={telemetry?.studentPushSubscribers ?? 0}
            isTournamentDay={isTournamentDay}
            onBroadcast={async (payload) => {
              await api.broadcastPush(payload);
              await reload();
            }}
            onPreviewAdmin={(payload) => api.previewAdminPush(payload)}
            onDelete={async (id) => {
              await api.deleteAnnouncement(id);
              await reload();
            }}
            onEdit={async (id, patch) => {
              await api.editAnnouncement(id, patch);
              await reload();
            }}
          />
        )}
        {tab === "schedule" && (
          <ScheduleTab
            schedule={schedule}
            onCascade={async (payload) => {
              await api.cascadeSchedule(payload);
              await reload();
            }}
            onSave={async (id, payload) => {
              await api.patchScheduleItem(id, {
                time: payload.time,
                end: payload.end,
                event: payload.event,
                location: payload.location,
                originalTime: payload.originalTime ?? '',
                originalEnd: payload.originalEnd ?? '',
                adjustmentReason: payload.adjustmentReason || '',
                notify: payload.notify,
              });
              await reload();
            }}
            onDelete={async (id) => {
              await api.deleteScheduleItem(id);
              await reload();
            }}
            onAdd={async (payload) => {
              const created = await api.postScheduleItem({
                time: payload.time,
                end: payload.end,
                event: payload.event,
                location: payload.location,
              });
              if (payload.adjustmentReason && created.item) {
                await api.patchScheduleItem(created.item.id, {
                  adjustmentReason: payload.adjustmentReason,
                });
              }
              await reload();
            }}
            onReorder={async (order) => {
              await api.reorderSchedule(order);
              await reload();
            }}
          />
        )}
        {tab === "livechat" && <LiveChatTab onQueueCount={setQueueCount} currentUserName={currentUser?.name} />}
        {tab === "subscribers" && (
          <SubscribersTab
            subscribers={subscribers}
            onExport={(emails) => {
              const blob = new Blob([emails.join("\n")], { type: "text/plain" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "lamt-subscribers.txt";
              a.click();
              URL.revokeObjectURL(url);
            }}
            onDelete={async (id) => {
              await api.deleteSubscriber(id);
              await reload();
            }}
          />
        )}
        {tab === "settings" && <SettingsTab telemetry={telemetry} onReload={reload} />}
        {tab === "team" && (
          <UsersTab
            users={users}
            currentUser={currentUser}
            onCreate={async (name) => {
              await api.postUser(name);
              await reloadUsers();
            }}
            onUpdate={async (id, patch) => {
              await api.patchUser(id, patch);
              await reloadUsers();
            }}
            onDelete={async (id) => {
              await api.deleteUser(id);
              await reloadUsers();
            }}
          />
        )}
        </div>
      </section>

      {/* Mobile-First 4-Tab Admin Operations Bar */}
      {currentUser?.role === "admin" && (
        <nav
          aria-label="Mobile admin operations"
          className="fixed inset-x-0 bottom-0 z-50 border-t-2 border-[#0F2439] bg-[#0F2439] text-white after:content-[''] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[120px] after:bg-[#0F2439] dark:border-[var(--color-border)] dark:bg-[#000000] dark:after:bg-[#000000] md:hidden"
        >
          <div className="grid grid-cols-4">
            {(
              [
                { key: "settings", label: "Control", icon: <BellIcon width={17} height={17} /> },
                { key: "schedule", label: "Schedule", icon: <CalendarIcon width={17} height={17} /> },
                { key: "announcements", label: "Push", icon: <PaperPlaneIcon width={17} height={17} /> },
                { key: "livechat", label: "Desk", badge: queueCount, icon: <ChatBubbleIcon width={17} height={17} /> },
              ] as const
            ).map((item) => {
              const selected = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  aria-current={selected ? "page" : undefined}
                  className={`relative flex h-[calc(60px+env(safe-area-inset-bottom))] flex-col items-center justify-end gap-1 pt-2 pb-[calc(8px+env(safe-area-inset-bottom))] text-[11px] font-extrabold transition-colors ${
                    selected
                      ? "bg-[#FFFFFF] text-[#0F2439] after:content-[''] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[120px] after:bg-[#FFFFFF]"
                      : "text-white/75 hover:text-white"
                  }`}
                >
                  <span className="relative">
                    {item.icon}
                    {"badge" in item && (item.badge ?? 0) > 0 && (
                      <span
                        className={`absolute -right-2 -top-1 h-2 w-2 rounded-full ${
                          selected ? "bg-[#0F2439]" : "bg-[#FFD100]"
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
  );
}