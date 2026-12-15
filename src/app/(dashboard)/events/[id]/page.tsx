"use client";
import { use, useState, useEffect } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useEventDetail, useEventDocuments, useEventAttendees } from "@/api/super-admin";
import { useClientEventDetail, useClientEventDocuments, useClientEventAttendees } from "@/api/client-events";
// Vote results come from two different endpoints. A super admin has no client
// scope, so the client hook below is gated on `isClient` and the admin one
// supplies the same shape for them.
import { useVoteResults } from "@/api/client-votes";
import { useAdminVoteResults } from "@/api/admin-votes";
import { useGetMe } from "@/api/auth/hooks";
import { useSuspendUserAccount } from "@/api/users";
import { ModuleBadge } from "@/components/custom/module-badge";
import { StatusBadge } from "@/components/custom/status-badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/Loader";
import { toast } from "sonner";
import Link from "next/link";
import { ArrowLeft, Radio, FileText } from "lucide-react";
import type { EventModule } from "@/types/mock";
import { DEFAULT_BRAND_COLOR } from "@/lib/utils";

// ── Tab components ────────────────────────────────────────────────────────────
import { EventOverviewTab }     from "./components/EventOverviewTab";
import { EventAttendeesTab }    from "./components/EventAttendeesTab";
import { EventDocumentsTab }    from "./components/EventDocumentsTab";
import { EventResolutionsTab }  from "./components/EventResolutionsTab";
import { EventBroadcastTab }    from "./components/EventBroadcastTab";
import { EventVoteResultsTab }  from "./components/EventVoteResultsTab";
import { EventPostAgmTab }      from "./components/EventPostAgmTab";
import { EventSettingsTab }     from "./components/EventSettingsTab";
import { EventStakeholderTab }          from "./components/EventStakeholderTab";
import { EventLaunchAudienceTab }      from "./components/EventLaunchAudienceTab";
import { EventLaunchInvitesTab }       from "./components/EventLaunchInvitesTab";
import { EventLaunchWaitlistTab }      from "./components/EventLaunchWaitlistTab";
import { EventChallengeApplicationsTab } from "./components/EventChallengeApplicationsTab";
import { EventChallengeJudgesTab }       from "./components/EventChallengeJudgesTab";
import { EventPressKitTab }              from "./components/EventPressKitTab";
import { EventLaunchMediaTab }           from "./components/EventLaunchMediaTab";
import type { LocalAgendaItem, EventShim } from "./components/types";
import { CachedImage } from "@/components/custom/cached-image";
import { isOwnerLevel } from "@/lib/permissions";

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * "Back" navigation for the event detail page. Previously this hard-pushed
 * to `/events`, which meant coming from anywhere else (a registrar's events
 * sub-page, a filtered Events list, Dashboard "Live Now", search results,
 * etc.) always dropped the user onto the unfiltered All Events page instead
 * of back where they came from. `router.back()` uses real browser history so
 * it returns to the actual referring page; falls back to `/events` only
 * when there's no in-app history to go back to (e.g. a bookmarked/direct
 * link landed straight on this page).
 */
function handleBack(router: ReturnType<typeof useRouter>) {
  if (typeof window !== "undefined" && window.history.length > 1) {
    router.back();
  } else {
    router.push("/events");
  }
}

function toModule(eventType?: string): string {
  if (!eventType) return "GENERAL";
  if (eventType === "AGM_EGM")                                      return "AGM";
  if (eventType === "PRODUCT_LAUNCH")                               return "LAUNCH";
  if (eventType === "INNOVATION_CHALLENGE" || eventType === "HACKATHON") return "HACKATHON";
  return "GENERAL";
}

function toFormatKey(fmt: string): EventShim["format"] {
  if (fmt === "VIRTUAL") return "virtual";
  if (fmt === "HYBRID")  return "hybrid";
  return "in-person";
}

// ── Page ──────────────────────────────────────────────────────────────────────

// Only genuine platform Super Admins hit the /api/v1/admin/* event
// endpoints. Every client-org role — client_admin, team "admin",
// event_manager, kyc_officer, judge, viewer — is scoped to a single
// organisation and must use the /api/v1/client/* endpoints instead.
// (event_manager/kyc_officer/judge used to be lumped in here, which caused
// "Event not found" for event_manager: they were being routed to the
// super-admin event-detail endpoint they have no access to.)
const ADMIN_ROLES = new Set(["super_admin", "superadmin", "super-admin"]);

function detectIsAdmin(user: { role?: string; roles?: string[] } | null | undefined): boolean {
  if (!user) return false;
  // Check single role string
  const role = (user.role ?? "").toLowerCase().replace(/[-\s]/g, "_");
  if (ADMIN_ROLES.has(role)) return true;
  // Check roles array (some API shapes return this instead)
  if (Array.isArray((user as any).roles)) {
    return (user as any).roles.some((r: string) =>
      ADMIN_ROLES.has((r ?? "").toLowerCase().replace(/[-\s]/g, "_"))
    );
  }
  return false;
}

export default function EventDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // ── Role detection ────────────────────────────────────────────────────────
  const { data: userResponse, isLoading: userLoading } = useGetMe();
  const currentUser  = userResponse?.data;
  // Wait for user to load before deciding; default false while loading so we
  // never fire admin endpoints for client users.
  const userReady    = !userLoading;
  const isAdmin      = userReady && detectIsAdmin(currentUser);
  const isClient     = userReady && !isAdmin;

  // ── Data — each hook only fires for the matching role ────────────────────
  const { data: adminEvent,  isLoading: adminLoading  } = useEventDetail(id, { enabled: isAdmin });
  const { data: clientEvent, isLoading: clientLoading } = useClientEventDetail(id, { enabled: isClient });
  const { data: adminDocs  }                             = useEventDocuments(id, { enabled: isAdmin });
  const { data: clientDocs }                             = useClientEventDocuments(id, "", { enabled: isClient });
  const { data: adminAttendees  }                        = useEventAttendees(id, 0, 50, "", { enabled: isAdmin });
  const { data: clientAttendees }                        = useClientEventAttendees(id, "", 0, 50, { enabled: isClient });
  const suspendUser = useSuspendUserAccount();

  const apiEvent          = isAdmin ? adminEvent    : clientEvent;
  const docsResponse      = isAdmin ? adminDocs     : clientDocs;
  const attendeesResponse = isAdmin ? adminAttendees : clientAttendees;
  const eventLoading      = !userReady || (isAdmin ? adminLoading : clientLoading);

  // Vote results — fetched for AGM events. The hook is always called (rules of hooks);
  // passing "" as eventId makes useVoteResults a no-op (enabled: !!eventId → false).
  const agmEventType      = toModule((apiEvent as any)?.eventType);
  const { data: voteResultsData } = useVoteResults(isClient && agmEventType === "AGM" ? id : "");
  // Super-admin read-only equivalent (AGM handoff #6 parity fix) — only fired
  // for super admin viewing an AGM event; client roles use voteResultsData above.
  const { data: adminVoteResultsData } = useAdminVoteResults(
    isAdmin && agmEventType === "AGM" ? id : ""
  );

  // ── UI state ──────────────────────────────────────────────────────────────
  const [tab,              setTab]             = useState(() => searchParams.get("tab") ?? "Overview");
  const [localStatus,      setLocalStatus]     = useState<string | null>(null);
  const [agendaItems,      setAgendaItems]     = useState<LocalAgendaItem[]>([]);

  // Reflect the active tab in the URL (?tab=…) so a reload / shared link lands
  // on the same tab instead of resetting to Overview.
  useEffect(() => {
    const current = searchParams.get("tab");
    if (tab !== current) {
      const params = new URLSearchParams(Array.from(searchParams.entries()));
      params.set("tab", tab);
      params.delete("view"); // Attendees' sub-table belongs to that tab only
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    }
  }, [tab, searchParams, pathname, router]);

  // ── Loading / error ───────────────────────────────────────────────────────
  if (eventLoading) return <Loader variant="page" text="Loading Event…" />;

  if (!apiEvent) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <p className="text-lg font-semibold text-[hsl(var(--foreground))]">Event not found</p>
        <p className="text-sm text-[hsl(var(--muted-foreground))] mt-1">This event may have been removed.</p>
        <Button variant="outline" className="mt-4 gap-2" onClick={() => handleBack(router)}>
          <ArrowLeft className="h-4 w-4" /> Back to Events
        </Button>
      </div>
    );
  }

  // ── Build compatibility shim ──────────────────────────────────────────────
  const rsvpCount = apiEvent.overview?.rsvps?.count    ?? apiEvent.rsvpCount          ?? apiEvent.registrationCount ?? 0;
  const capacity  = apiEvent.overview?.rsvps?.capacity ?? apiEvent.maximumCapacity    ?? null;

  const event: EventShim = {
    ...apiEvent,
    // registerName is primary per API spec; fall back to the admin-side aliases.
    organiser: (apiEvent as any).registerName ?? apiEvent.organizerName ?? apiEvent.stakeholderName ?? "",
    venue:     apiEvent.location ?? apiEvent.venue ?? "",
    rsvpCount,
    capacity,
    endTime:   "",
    format:    toFormatKey(apiEvent.format),
    module:    toModule(apiEvent.eventType),
    // Register brand colour (F4), inherited live from the event's register.
    // Backend now populates `branding.brandColor` consistently on every
    // event-serving payload (handoff item 7) — no more probing aliases.
    color:     (apiEvent as any).branding?.brandColor ?? DEFAULT_BRAND_COLOR,
    agenda:    (apiEvent.agenda ?? agendaItems) as LocalAgendaItem[],
  };

  // ── Defensive response unwraps ────────────────────────────────────────────
  const participants: any[] =
    Array.isArray(attendeesResponse)                  ? attendeesResponse :
    Array.isArray((attendeesResponse as any)?.attendees)  ? (attendeesResponse as any).attendees :
    Array.isArray((attendeesResponse as any)?.content)    ? (attendeesResponse as any).content :
    Array.isArray((attendeesResponse as any)?.participants) ? (attendeesResponse as any).participants :
    Array.isArray((attendeesResponse as any)?.data)       ? (attendeesResponse as any).data :
    [];
  // `participants.length` is only the current page (50 rows). Prefer the
  // endpoint's total so the AGM overview remains correct for large events.
  const attendeesCount =
    (attendeesResponse as any)?.totalCount ??
    (attendeesResponse as any)?.totalElements ??
    participants.length;

  const _docsRaw = (docsResponse as any)?.data ?? docsResponse;
  const eventDocs: any[] =
    Array.isArray(_docsRaw)                ? _docsRaw :
    Array.isArray(_docsRaw?.documents)     ? _docsRaw.documents :
    Array.isArray(_docsRaw?.content)       ? _docsRaw.content :
    [];

  // ── Derived flags ─────────────────────────────────────────────────────────
  const fill        = capacity && capacity > 0 ? Math.min(Math.round((rsvpCount / capacity) * 100), 100) : null;
  const isAGM       = event.module === "AGM";
  const isLAUNCH    = event.module === "LAUNCH";
  const isGENERAL   = event.module === "GENERAL";
  const isHACKATHON = event.module === "HACKATHON";
  const eventType = String((apiEvent as any).eventType ?? "").toUpperCase();
  const inviteOnlyEventType =
    eventType === "PRODUCT_LAUNCH" ||
    eventType === "GENERAL_EVENT" ||
    eventType === "INNOVATION_CHALLENGE";
  const audienceTargeting = String(
    (apiEvent as any).audienceTargeting ??
      (apiEvent as any).productLaunchConfig?.audienceTargeting ??
      (apiEvent as any).innovationChallengeConfig?.audienceTargeting ??
      (apiEvent as any).generalEventConfig?.audienceTargeting ??
      ""
  ).toUpperCase();
  const isInviteOnly = inviteOnlyEventType && audienceTargeting === "INVITE_ONLY";
  const currentStatus = localStatus ?? event.status?.toLowerCase();

  function handleStatusChange(status: string) {
    setLocalStatus(status);
    toast.success(`Event status updated to "${status}"`);
  }

  // ── Tabs ──────────────────────────────────────────────────────────────────
  const isSuperAdmin =
    (currentUser?.role ?? "").toLowerCase().replace(/[-\s]/g, "_") === "super_admin" ||
    (Array.isArray((currentUser as any)?.roles) && (currentUser as any).roles.some((r: string) =>
      (r ?? "").toLowerCase().replace(/[-\s]/g, "_") === "super_admin"
    ));

  // Only the organisation's actual owner may open/close resolution voting —
  // team roles (Admin, Event Manager, Viewer, Judge) can view resolutions
  // but shouldn't control the live vote.
  const isClientAdmin = isOwnerLevel(currentUser?.role);

  // Event Manager doesn't get the Innovation Challenges section in the
  // sidebar, so keep the "View Applications" shortcut (which drops them
  // into that same feature area) hidden here too for consistency.
  const isEventManager = (currentUser?.role ?? "").toLowerCase().replace(/[-\s]/g, "_") === "event_manager";

  // Viewer role — read-only access to all events. No write actions anywhere:
  // no add/edit/delete resolutions or agenda, no vote control, no broadcast,
  // no settings/status/zoom/feature changes, no attendee import/add/delete.
  const isViewer = (currentUser?.role ?? "").toLowerCase().replace(/[-\s]/g, "_") === "viewer";

  const TABS = [
    "Overview",
    "Attendees",
    // Innovation Challenge / Hackathon events — surface Applications + Judging
    // directly on the event detail page for super admin (previously only
    // reachable via the separate /hackathons/{id} area, which itself only
    // showed Overview/Leaderboard/Judges — no Applications tab — for this role).
    ...(isHACKATHON && isSuperAdmin ? ["Applications", "Judging"] : []),
    // Registrar tab only for super admin (overview already shows it for others)
    ...(isSuperAdmin ? ["Registrar"] : []),
    // Documents should always be visible, regardless of role or module — it was
    // previously bundled into the AGM+super-admin exclusion below and got hidden
    // along with the AGM-voting-specific tabs by mistake.
    "Documents",
    // For AGM + super admin: only a read-only Vote Results tab (AGM handoff #6
    // parity fix) — Resolutions/Stakeholders/Post-AGM/Settings etc. stay hidden,
    // super admin has no write access to any of those.
    ...(isSuperAdmin && isAGM ? ["Vote Results"] : [
      ...(isAGM ? ["Resolutions"] : []),
      // Invite-only Product, General, and Innovation events all use the same
      // event-level tier and invite APIs. Keep tier management available for
      // every supported invite-only event, not only Product Launch events.
      ...(!isSuperAdmin && isInviteOnly ? ["Audience Tiers", "Invites"] : []),
      ...(!isSuperAdmin && isLAUNCH ? ["Waitlist"] : []),
      // Press Kit (F2) — Product Launch events. Client admin: full CRUD;
      // super admin + Viewer: read-only (super admin reads /admin endpoint).
      ...(isLAUNCH ? ["Press Kit"] : []),
      // Media gallery — every event type as of the backend's 2026-09-14 change. The
      // `launch-media` path is a historical name, not a restriction: the type guard was
      // dropped, and the rows key off the event. Client admin only, because there is still
      // no /admin read path for the gallery.
      ...(!isSuperAdmin ? ["Media"] : []),
      // Broadcast is a write operation — hidden for super admin and Viewer (read-only)
      ...(!isSuperAdmin && !isViewer ? ["Broadcast"] : []),
      ...(isAGM ? ["Vote Results", "Post-AGM"] : []),
      // Super admin and Viewer are read-only for events — no settings/mutations
      ...(!isSuperAdmin && !isViewer ? ["Settings"] : []),
    ]),
  ];

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div>
      {/* ── Page header ── */}
      <div className="mb-6">
        <button
          onClick={() => handleBack(router)}
          className="flex items-center gap-1.5 text-sm text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] mb-4 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <ModuleBadge module={event.module as EventModule} />
              <StatusBadge status={currentStatus} />
              {/* A webinar behaves differently enough from a meeting — attendees
                  cannot unmute — that it belongs in the header, not buried in
                  Settings. */}
              {(apiEvent as any)?.zoomMeeting?.type === "WEBINAR" && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider rounded-full px-2 py-0.5 bg-[#7c22c9]/10 text-[#7c22c9]">
                  Webinar
                </span>
              )}
              {(apiEvent as any)?.livenessRequired === false && (
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider rounded-full px-2 py-0.5 bg-amber-100 text-amber-700"
                  title="The selfie check is off for this event: shareholders register with a verified BVN alone. Change it in Settings."
                >
                  Liveness off
                </span>
              )}
              {!isAGM && (apiEvent as any)?.ninSelfieRequired === false && (
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider rounded-full px-2 py-0.5 bg-amber-100 text-amber-700"
                  title="The NIN selfie check is off for this event: participants register with a verified NIN alone. Change it in Settings."
                >
                  NIN selfie off
                </span>
              )}
              {currentStatus === "live" && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-red-600 bg-red-50 rounded-full px-2 py-0.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
                  LIVE
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold text-[hsl(var(--foreground))] leading-tight">{event.title}</h1>
            <p className="text-sm text-[hsl(var(--muted-foreground))] mt-1">{event.organiser}</p>
          </div>
          <div className="flex items-center gap-2">
            {isHACKATHON && !isSuperAdmin && !isEventManager && !isViewer && (
              <Link href={`/hackathons/${id}`}>
                <Button variant="outline" className="gap-2">
                  <FileText className="h-4 w-4" /> View Applications
                </Button>
              </Link>
            )}
            {currentStatus === "live" && !isSuperAdmin && !isViewer && (
              <Link href={`/events/live?eventId=${id}`}>
                <Button className="gap-2 bg-red-600 hover:bg-red-700 text-white">
                  <Radio className="h-4 w-4" /> Control Room
                </Button>
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* ── Tab bar ── */}
      <div className="flex items-center gap-1 bg-[hsl(var(--muted))] rounded-full p-1 w-full mb-5 flex-wrap">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex-1 px-3 py-1.5 rounded-full text-sm font-medium transition-all text-center whitespace-nowrap min-w-[80px] ${
              tab === t
                ? "bg-white shadow-sm text-[hsl(var(--foreground))]"
                : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* ── Tab panels ── */}
      {tab === "Overview"           && <EventOverviewTab    event={event} fill={fill} eventDocs={eventDocs} agendaItems={agendaItems} isAGM={isAGM} onNavigate={setTab} stakeholderName={apiEvent.stakeholderName || undefined} organiserLogoUrl={(apiEvent as any).branding?.logoUrl ?? undefined} organiserRegisterId={(apiEvent as any).registerId ?? undefined} registrarId={(apiEvent as any).registrarId ?? undefined} attendeesCount={attendeesCount} isSuperAdmin={isSuperAdmin} />}
      {tab === "Attendees"          && <EventAttendeesTab   participants={participants} suspendUser={suspendUser} eventId={id} isAGM={isAGM} isNinEvent={!isAGM && (apiEvent as any)?.ninSelfieRequired != null} />}
      {tab === "Applications" && isHACKATHON && isSuperAdmin && <EventChallengeApplicationsTab challengeId={id} />}
      {tab === "Judging"      && isHACKATHON && isSuperAdmin && <EventChallengeJudgesTab       challengeId={id} />}
      {tab === "Registrar" && isSuperAdmin && (
        <EventStakeholderTab
          stakeholderName={apiEvent.stakeholderName || undefined}
          stakeholderData={apiEvent as any}
        />
      )}
      {tab === "Documents"          && <EventDocumentsTab   eventId={id} agmNoticeUrl={(apiEvent as any).agmConfig?.agmNoticeUrl ?? undefined} isAdmin={isAdmin} readOnly={isViewer} />}
      {tab === "Resolutions"         && isAGM && <EventResolutionsTab        eventId={id} isAGM={isAGM} agmResolutions={(apiEvent as any).agmConfig?.resolutions ?? []} agendaItems={agendaItems} setAgendaItems={setAgendaItems} isSuperAdmin={isSuperAdmin || isViewer} useAdminEndpoints={isSuperAdmin} canControlVoting={isClientAdmin} />}
      {tab === "Audience Tiers" && !isSuperAdmin && isInviteOnly && <EventLaunchAudienceTab    eventId={id} />}
      {tab === "Invites"        && !isSuperAdmin && isInviteOnly && <EventLaunchInvitesTab     eventId={id} />}
      {tab === "Waitlist"       && !isSuperAdmin && isLAUNCH && <EventLaunchWaitlistTab    eventId={id} />}
      {tab === "Press Kit"      && isLAUNCH && <EventPressKitTab eventId={id} readOnly={isSuperAdmin || isViewer} isSuperAdmin={isSuperAdmin} />}
      {tab === "Media"          && !isSuperAdmin && <EventLaunchMediaTab eventId={id} readOnly={isViewer} />}
      {tab === "Broadcast" && !isSuperAdmin && <EventBroadcastTab eventId={id} />}
      {tab === "Vote Results"       && isAGM && <EventVoteResultsTab voteResults={isSuperAdmin ? adminVoteResultsData : voteResultsData} />}
      {tab === "Post-AGM"           && isAGM && <EventPostAgmTab     event={event} voteResults={isSuperAdmin ? adminVoteResultsData : voteResultsData} eventId={id} />}
      {tab === "Settings" && !isSuperAdmin && <EventSettingsTab
        eventId={id}
        title={event.title}
        organiser={event.organiser}
        description={apiEvent.description}
        format={(apiEvent as any).format ?? ""}
        date={(apiEvent as any).date ?? ""}
        endDate={(apiEvent as any).endDate ?? ""}
        startTime={(apiEvent as any).startTime ?? ""}
        venue={(apiEvent as any).venue ?? (apiEvent as any).location ?? ""}
        streamUrl={(apiEvent as any).streamUrl ?? ""}
        maximumCapacity={(apiEvent as any).maximumCapacity ?? (apiEvent as any).capacity ?? null}
        currentStatus={currentStatus}
        isProductLaunch={isLAUNCH}
        isChallenge={isHACKATHON}
        flyerUrl={
          // Top-level is the storage now; the per-config copies are echoes kept for
          // compatibility, so they are only a fallback for a pre-2026-09-14 response.
          (apiEvent as any).flyerUrl ??
          (apiEvent as any).productLaunchConfig?.flyerUrl ??
          (apiEvent as any).innovationChallengeConfig?.flyerUrl ??
          ""
        }
        featured={(apiEvent as any).featured ?? false}
        zoomMeeting={(apiEvent as any).zoomMeeting ?? null}
        onStatusChange={handleStatusChange}
      />}
    </div>
  );
}
