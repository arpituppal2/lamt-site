// ─── SHARED TYPES — strictly DB-driven (no hardcoded placeholder schedule/updates) ───

export type TournamentMode = 'OFFSEASON' | 'PRE_LAUNCH' | 'LIVE_DAY' | 'POST_EVENT';

export type AudienceRole = 'all' | 'competitor' | 'coach' | 'parent';

export interface SiteConfig {
  mode: TournamentMode;
  eventName: string;
  targetTimestamp: string;
  offseasonSubtitle: string;
  showArrivalPrompt?: boolean;
  reminderDays?: number[];
}

export interface ScheduleItem {
  id: number;
  time: string;
  end: string;
  event: string;
  location: string;
  originalTime?: string;
  originalEnd?: string;
  adjustmentReason?: string;
  position?: number;
}

export interface Update {
  id: number;
  timestamp: string;
  title?: string;
  body: string;
  priority?: string;
}

export interface ChatMessage {
  id: number;
  sender: 'user' | 'staff';
  staffName?: string;
  body: string;
  createdAt: string;
}

export interface LiveChat {
  id: number;
  name: string;
  email: string | null;
  status: 'waiting' | 'active' | 'closed';
  claimedBy?: string | null;
  createdAt: string;
  claimedAt: string | null;
  closedAt: string | null;
  messages: ChatMessage[];
  position?: number;
}

export interface User {
  id: number;
  name: string;
  role: 'off' | 'volunteer' | 'admin';
  permanent: boolean;
  createdAt: string;
}

export const DEFAULT_SCHEDULE: ScheduleItem[] = [];

export const DEFAULT_UPDATES: Update[] = [];
