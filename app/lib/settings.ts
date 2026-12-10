import type { TournamentMode } from "../live/types";

export type SiteMode = "offseason" | "countdown" | "tournament" | "post_event";

export function siteModeToTournamentMode(mode: SiteMode | string | undefined): TournamentMode {
  if (mode === "countdown" || mode === "PRE_LAUNCH") return "PRE_LAUNCH";
  if (mode === "tournament" || mode === "LIVE_DAY") return "LIVE_DAY";
  if (mode === "post_event" || mode === "POST_EVENT") return "POST_EVENT";
  return "OFFSEASON";
}

export function tournamentModeToSiteMode(mode: TournamentMode | string | undefined): SiteMode {
  if (mode === "PRE_LAUNCH" || mode === "countdown") return "countdown";
  if (mode === "LIVE_DAY" || mode === "tournament") return "tournament";
  if (mode === "POST_EVENT" || mode === "post_event") return "post_event";
  return "offseason";
}

export interface Competition {
  id: string;
  name: string;
  subtitle: string;
  date: string;
  showOnHome: boolean;
  registerEnabled: boolean;
  registerUrl: string;
  archived: boolean;
}

export interface ParsedSiteSettings {
  siteMode: SiteMode;
  competitions: Competition[];
}

export function isValidRegisterUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const DEFAULT_TOURNAMENT_TIMESTAMP = "2027-02-27T08:00:00-08:00";

export function normalizeEventTimestamp(raw: string | undefined): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T08:00:00-08:00`;
  }
  return trimmed;
}

export function formatCompetitionDate(iso: string): string {
  const normalized = normalizeEventTimestamp(iso);
  if (!normalized) return "";
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
  });
}

function normalizeCompetition(raw: Partial<Competition>, index: number): Competition {
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `comp-${index + 1}`,
    name: typeof raw.name === "string" ? raw.name : "",
    subtitle: typeof raw.subtitle === "string" ? raw.subtitle : "",
    date: typeof raw.date === "string" ? raw.date : "",
    showOnHome: raw.showOnHome !== false,
    registerEnabled: Boolean(raw.registerEnabled),
    registerUrl: typeof raw.registerUrl === "string" ? raw.registerUrl : "",
    archived: Boolean(raw.archived),
  };
}

export function parseSiteSettings(raw: Record<string, string> | undefined | null): ParsedSiteSettings {
  const settings = raw ?? {};
  let siteMode: SiteMode = "offseason";
  if (
    settings.site_mode === "countdown" ||
    settings.site_mode === "tournament" ||
    settings.site_mode === "offseason" ||
    settings.site_mode === "post_event"
  ) {
    siteMode = settings.site_mode;
  }

  let competitions: Competition[] = [];
  if (settings.competitions) {
    try {
      const parsed = JSON.parse(settings.competitions);
      if (Array.isArray(parsed)) {
        competitions = parsed
          .filter((item): item is Partial<Competition> => Boolean(item && typeof item === "object"))
          .map((item, idx) => normalizeCompetition(item, idx));
        return { siteMode, competitions };
      }
    } catch {
      // Fall back to legacy fields if competitions JSON is malformed
    }
  }

  // Legacy migration fallback when competitions array has not been saved yet
  const globalRegEnabled = settings.register_enabled === "true";
  const globalRegUrl = settings.register_url || "";

  const e1Name = settings.event1_name || (!settings.event1_name ? settings.tournament_name || "" : "");
  const e1Date = settings.event1_date || (!settings.event1_date ? settings.tournament_date || "" : "");
  if (e1Name || e1Date || globalRegEnabled || globalRegUrl) {
    competitions.push({
      id: "comp-1",
      name: e1Name || "LAMT Event 1",
      subtitle: "",
      date: e1Date,
      showOnHome: true,
      registerEnabled: globalRegEnabled,
      registerUrl: globalRegUrl,
      archived: false,
    });
  }

  if (settings.event2_name || settings.event2_date) {
    competitions.push({
      id: "comp-2",
      name: settings.event2_name || "LAMT Event 2",
      subtitle: "",
      date: settings.event2_date || "",
      showOnHome: true,
      registerEnabled: false,
      registerUrl: "",
      archived: false,
    });
  }

  return { siteMode, competitions };
}

export function getActiveCompetitions(competitions: Competition[]): Competition[] {
  return competitions.filter((c) => !c.archived);
}

export function getVisibleCompetitions(competitions: Competition[]): Competition[] {
  return competitions.filter((c) => !c.archived && c.showOnHome);
}

export function getOpenRegistrations(competitions: Competition[]): Competition[] {
  return competitions.filter(
    (c) => !c.archived && c.registerEnabled && isValidRegisterUrl(c.registerUrl),
  );
}
