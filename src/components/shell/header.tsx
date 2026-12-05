"use client";
import { usePathname, useRouter } from "next/navigation";
import { UserAvatar } from "@/components/custom/user-avatar";
import { useState, useRef, useEffect, useCallback } from "react";
import { Bell, Search, ChevronRight, CalendarDays, Users, Building2, X, Compass } from "lucide-react";
import { NOTIFICATION_SOUND_KEY } from "@/app/(dashboard)/settings/page";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useGetMe, useLogout } from "@/api/auth/hooks";
import { useClientStakeholder } from "@/api/client-organisation";
import {
  useAdminNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  useClientNotifications,
  useMarkClientNotificationRead,
  useMarkAllClientNotificationsRead,
} from "@/api/notifications";
import {
  useJudgeNotifications,
  useMarkJudgeNotificationRead,
  useMarkAllJudgeNotificationsRead,
} from "@/api/judge";
import { useGlobalSearch } from "@/api/super-admin";
import { useClientSearch, type SearchEvent, type SearchTeamMember, type SearchDocument } from "@/api/client-search";
import { timeAgo, resolveRole, isSuperAdminRole } from "@/lib/utils";
import { notificationTypeColor } from "@/lib/notification";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useTour } from "@/components/tour/tour-provider";
import { resolveImageUrl } from "@/lib/image-cache";

// ---------------------------------------------------------------------------
// Web Audio notification chime
// ---------------------------------------------------------------------------
function playNotificationChime() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    // Two-tone soft chime: E5 then G#5
    const notes = [659.25, 830.61];
    notes.forEach((freq, i) => {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
      osc.start(start);
      osc.stop(start + 0.55);
    });
  } catch {
    // AudioContext not available (SSR or blocked)
  }
}

const ROUTE_LABELS: Record<string, string> = {
  "/": "Dashboard",
  "/events": "All Events",
  "/events/create": "Create Event",
  "/events/live": "Live Control Room",
  "/events/votes": "Vote Results",
  "/hackathons": "Challenges",
  "/hackathons/applications": "Applications",
  "/hackathons/judging": "Judging",
  "/participants": "All Users",
  "/admin/liveness": "Liveness Support",
  "/participants/kyc": "KYC Queue",
  "/documents": "Document Vault",
  "/analytics": "Analytics",
  "/votes": "Vote Records",
  "/notifications": "Notifications",
  "/profile": "My Profile",
  "/settings": "Platform Settings",
  "/settings/roles": "Roles & Access",
};

function getBreadcrumbs(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) return [{ label: "Dashboard", href: "/" }];
  const crumbs = [{ label: "Dashboard", href: "/" }];
  let current = "";
  for (const part of parts) {
    current += "/" + part;
    const label = ROUTE_LABELS[current] ?? part.charAt(0).toUpperCase() + part.slice(1);
    crumbs.push({ label, href: current });
  }
  return crumbs;
}

function getInitials(name: string) {
  return name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
}

export function Header() {
  const pathname  = usePathname();
  const router    = useRouter();
  const { data: userResponse } = useGetMe();
  const currentUser = userResponse?.data;
  const { mutate: logout } = useLogout();
  const { available: tours, start: startTour } = useTour();
  const breadcrumbs = getBreadcrumbs(pathname);

  // ── Role detection — must come before hooks that depend on it ─────────────
  const isAdmin  = isSuperAdminRole(resolveRole(currentUser));
  const isViewer = resolveRole(currentUser) === "viewer";
  const isJudge  = resolveRole(currentUser) === "judge";

  // ── Search state ───────────────────────────────────────────────────────────
  const [searchInput, setSearchInput] = useState("");
  const [searchOpen, setSearchOpen]   = useState(false);
  const debouncedQ = useDebouncedValue(searchInput, 350);
  const searchRef  = useRef<HTMLDivElement>(null);

  // Both hooks called unconditionally (Rules of Hooks).
  // Pass empty string to disable the hook that doesn't apply to the current role.
  const { data: adminSearchResults, isFetching: adminSearching } = useGlobalSearch({
    q: isAdmin ? debouncedQ : "",
    limit: 5,
  });
  const { data: clientSearchResults, isFetching: clientSearching } = useClientSearch(
    isAdmin ? "" : debouncedQ,
    5
  );

  const searching = isAdmin ? adminSearching : clientSearching;

  // Admin result groups: events / users / clientAdmins / stakeholders
  const resultEvents: SearchEvent[] = isAdmin ? (adminSearchResults?.events as SearchEvent[] || []) : (clientSearchResults?.events || []);
  const resultParticipants = isAdmin ? (adminSearchResults?.users ?? adminSearchResults?.participants ?? []) : [];
  const resultClientAdmins = isAdmin ? (adminSearchResults?.clientAdmins ?? []) : [];
  const resultStakeholders = isAdmin ? (adminSearchResults?.stakeholders ?? []) : [];
  // Client-only groups
  const resultTeamMembers: SearchTeamMember[] = isAdmin ? [] : (clientSearchResults?.teamMembers || []);
  const resultDocuments:   SearchDocument[]    = isAdmin ? [] : (clientSearchResults?.documents    || []);

  const hasResults = resultEvents.length + resultParticipants.length + resultClientAdmins.length + resultStakeholders.length + resultTeamMembers.length + resultDocuments.length > 0;
  const totalResults = hasResults
    ? resultEvents.length + resultParticipants.length + resultClientAdmins.length + resultStakeholders.length + resultTeamMembers.length + resultDocuments.length
    : 0;

  // Close dropdown when clicking outside
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  function handleSearchNav(href: string) {
    setSearchOpen(false);
    setSearchInput("");
    router.push(href);
  }

  // ── Stakeholder logo for client users ──────────────────────────────────────
  const { data: stakeholder } = useClientStakeholder({ enabled: !!currentUser && !isAdmin });

  // The login-time snapshot, same last resort the sidebar footer uses. Without
  // it the header and the sidebar disagreed for any user whose logo only ever
  // arrived at login — a judge saw their picture bottom-left and their initials
  // top-right, on the same screen. Read in an effect because localStorage is
  // client-only and reading it during render would not match the server's HTML.
  const [storedLogoUrl, setStoredLogoUrl] = useState<string | null>(null);
  const [avatarBroken,  setAvatarBroken]  = useState(false);

  useEffect(() => {
    try { setStoredLogoUrl(window.localStorage.getItem("userLogoUrl")); } catch { /* blocked storage */ }
  }, []);

  const resolvedAvatar =
    // Company/org logo only — the personal profile photo must not stand in for it.
    stakeholder?.logoUrl || (currentUser as any)?.logoUrl || storedLogoUrl || null;

  // Reset the error flag when the URL changes, so a later good logo is not
  // suppressed by an earlier broken one.
  useEffect(() => { setAvatarBroken(false); }, [resolvedAvatar]);

  const avatarSrc = avatarBroken ? null : resolveImageUrl(resolvedAvatar);

  // ── Admin notifications — only fetch when role is confirmed ───────────────
  const { data: adminUnreadData } = useAdminNotifications(0, 1, false, isAdmin);
  const { data: adminNotifData  } = useAdminNotifications(0, 5, undefined, isAdmin);
  const { mutate: markAdminRead } = useMarkNotificationRead();
  const { mutate: markAllAdminRead, isPending: markingAllAdmin } = useMarkAllNotificationsRead();

  // ── Client notifications — every client-org role except Judge (Judge has
  // its own dedicated /api/v1/judge/notifications feed below) ───────────────
  const { data: clientNotifData  } = useClientNotifications(0, 5, undefined, !isAdmin && !isJudge);
  const { mutate: markClientRead } = useMarkClientNotificationRead();
  const { mutate: markAllClientRead, isPending: markingAllClient } = useMarkAllClientNotificationsRead();

  // ── Judge notifications — GET /api/v1/judge/notifications ─────────────────
  const { data: judgeNotifData  } = useJudgeNotifications(0, 5, undefined, isJudge);
  const { mutate: markJudgeRead } = useMarkJudgeNotificationRead();
  const { mutate: markAllJudgeRead, isPending: markingAllJudge } = useMarkAllJudgeNotificationsRead();

  const markingAllRead = isAdmin ? markingAllAdmin : isJudge ? markingAllJudge : markingAllClient;
  function markAllRead() {
    if (isAdmin)      markAllAdminRead();
    else if (isJudge) markAllJudgeRead();
    else              markAllClientRead();
  }

  // ── Unified values ─────────────────────────────────────────────────────────
  const unreadCount = isAdmin
    ? (adminUnreadData?.unreadCount ?? (adminUnreadData as any)?.totalUnread ?? 0)
    : isJudge
    ? (judgeNotifData?.unreadCount ?? 0)
    : (clientNotifData?.unreadCount ?? 0);

  const notifications: any[] = isAdmin
    ? (adminNotifData?.notifications ?? (adminNotifData as any)?.content ?? [])
    : isJudge
    ? (judgeNotifData?.notifications ?? [])
    : (clientNotifData?.notifications ?? (clientNotifData as any)?.content ?? []);

  function markAsRead(id: string) {
    if (isAdmin)      markAdminRead(id);
    else if (isJudge) markJudgeRead(id);
    else              markClientRead(id);
  }

  // ── Notification sound — chime when unread count increases ─────────────────
  const prevUnread = useRef(unreadCount);
  useEffect(() => {
    if (unreadCount > prevUnread.current) {
      const soundEnabled = localStorage.getItem(NOTIFICATION_SOUND_KEY) !== "false";
      if (soundEnabled) playNotificationChime();
    }
    prevUnread.current = unreadCount;
  }, [unreadCount]);

  function handleLogout() { logout(); }

  return (
    <header className="sticky top-0 z-30 min-h-14 flex items-center border-b border-[hsl(var(--border))] bg-[hsl(var(--background)/0.95)] backdrop-blur px-6 py-3 gap-4">

      {/* Breadcrumbs */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-sm">
        {breadcrumbs.map((crumb, i) => (
          <span key={crumb.href} className="flex min-w-0 max-w-full items-center gap-1.5">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />}
            <span className={`${i === breadcrumbs.length - 1 ? "font-semibold text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]"} min-w-0 break-words [overflow-wrap:anywhere]`}>
              {crumb.label}
            </span>
          </span>
        ))}
      </div>

      {/* ── Global Search — hidden for Judge (their view is scoped to assigned challenges only) ── */}
      {!isJudge && (
      <div ref={searchRef} data-tour="global-search" className="hidden md:flex items-center relative w-full max-w-md">
        <Search className="absolute left-3 h-4 w-4 text-[hsl(var(--muted-foreground))] pointer-events-none z-10" />
        <Input
          type="search"
          name="global-navigation-search"
          autoComplete="off"
          placeholder="Search events, participants, organisations…"
          value={searchInput}
          onChange={(e) => { setSearchInput(e.target.value); setSearchOpen(true); }}
          onFocus={() => { if (searchInput) setSearchOpen(true); }}
          className="pl-9 pr-8 h-8 text-sm bg-[hsl(var(--muted))] border-transparent focus:bg-white focus:border-[hsl(var(--border))]"
        />
        {searchInput && (
          <button
            onClick={() => { setSearchInput(""); setSearchOpen(false); }}
            className="absolute right-2 h-4 w-4 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        {/* Results dropdown */}
        {searchOpen && debouncedQ.trim().length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-[hsl(var(--border))] rounded-xl shadow-lg z-50 overflow-hidden max-h-[420px] overflow-y-auto">

            {/* Status bar */}
            <div className="px-4 py-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] flex items-center justify-between">
              <span className="text-xs text-[hsl(var(--muted-foreground))]">
                {searching ? "Searching…" : hasResults ? `${totalResults} result${totalResults !== 1 ? "s" : ""}` : "No results"}
              </span>
              <span className="text-xs text-[hsl(var(--muted-foreground))] font-mono">"{debouncedQ}"</span>
            </div>

            {!searching && !hasResults && (
              <div className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                No matches for "{debouncedQ}"
              </div>
            )}

            {/* Events group */}
            {resultEvents.length > 0 && (
              <div>
                <div className="px-4 pt-3 pb-1 flex items-center gap-1.5">
                  <CalendarDays className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                  <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))] uppercase tracking-wide">Events</span>
                </div>
                {resultEvents.map((e) => (
                  <button
                    key={e.id}
                    onClick={() => handleSearchNav(`/events/${e.id}`)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[hsl(var(--muted)/0.5)] transition-colors text-left"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{e.title}</p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))]">{e.date}</p>
                    </div>
                    <span className="text-xs text-[hsl(var(--muted-foreground))] shrink-0 capitalize">{e.status?.toLowerCase()}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Participants group */}
            {resultParticipants.length > 0 && (
              <div>
                <div className="px-4 pt-3 pb-1 flex items-center gap-1.5 border-t border-[hsl(var(--border)/0.5)]">
                  <Users className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                  <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))] uppercase tracking-wide">Participants</span>
                </div>
                {resultParticipants.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => handleSearchNav(`/participants/${p.id}`)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[hsl(var(--muted)/0.5)] transition-colors text-left"
                  >
                    <UserAvatar
                      src={p.avatarUrl}
                      initials={p.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                      color={p.avatarColor}
                      size={28}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{p.fullName}</p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))] truncate">{p.email}</p>
                    </div>
                    <span className="text-xs text-[hsl(var(--muted-foreground))] capitalize shrink-0">{p.kycStatus?.toLowerCase()}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Stakeholders group (admin only) */}
            {resultStakeholders.length > 0 && (
              <div>
                <div className="px-4 pt-3 pb-1 flex items-center gap-1.5 border-t border-[hsl(var(--border)/0.5)]">
                  <Building2 className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                  <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))] uppercase tracking-wide">Organisations</span>
                </div>
                {resultStakeholders.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => handleSearchNav(`/registers/${s.id}`)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[hsl(var(--muted)/0.5)] transition-colors text-left"
                  >
                    <div className="h-7 w-7 rounded-lg bg-[hsl(var(--muted))] flex items-center justify-center shrink-0">
                      <Building2 className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{s.companyName ?? s.name}</p>
                      {s.industry && <p className="text-xs text-[hsl(var(--muted-foreground))]">{s.industry}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Client Admins group (super admin only) */}
            {resultClientAdmins.length > 0 && (
              <div>
                <div className="px-4 pt-3 pb-1 flex items-center gap-1.5 border-t border-[hsl(var(--border)/0.5)]">
                  <Users className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                  <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))] uppercase tracking-wide">Client Admins</span>
                </div>
                {resultClientAdmins.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => handleSearchNav(`/admin/client-admins/${a.id}`)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[hsl(var(--muted)/0.5)] transition-colors text-left"
                  >
                    <UserAvatar
                      src={a.avatarUrl}
                      initials={a.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                      color={a.avatarColor}
                      size={28}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{a.fullName}</p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))] truncate">{a.organisationName}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Team Members group (client only) */}
            {resultTeamMembers.length > 0 && (
              <div>
                <div className="px-4 pt-3 pb-1 flex items-center gap-1.5 border-t border-[hsl(var(--border)/0.5)]">
                  <Users className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                  <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))] uppercase tracking-wide">Team Members</span>
                </div>
                {resultTeamMembers.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => handleSearchNav("/settings/team")}
                    className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[hsl(var(--muted)/0.5)] transition-colors text-left"
                  >
                    <UserAvatar
                      src={m.avatarUrl}
                      initials={m.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                      color={m.avatarColor}
                      size={28}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{m.fullName}</p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))] truncate">{m.email}</p>
                    </div>
                    <span className="text-xs text-[hsl(var(--muted-foreground))] capitalize shrink-0">{m.role?.toLowerCase()}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Documents group (client only) */}
            {resultDocuments.length > 0 && (
              <div>
                <div className="px-4 pt-3 pb-1 flex items-center gap-1.5 border-t border-[hsl(var(--border)/0.5)]">
                  <CalendarDays className="h-3 w-3 text-[hsl(var(--muted-foreground))]" />
                  <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))] uppercase tracking-wide">Documents</span>
                </div>
                {resultDocuments.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => handleSearchNav(d.eventId ? `/events/${d.eventId}` : "/documents")}
                    className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[hsl(var(--muted)/0.5)] transition-colors text-left"
                  >
                    <div className="h-7 w-7 rounded-lg bg-[hsl(var(--muted))] flex items-center justify-center shrink-0">
                      <Building2 className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[hsl(var(--foreground))] truncate">{d.title}</p>
                      {d.fileType && <p className="text-xs text-[hsl(var(--muted-foreground))] uppercase">{d.fileType}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      <div className="flex items-center gap-2 shrink-0">
        {/* Notifications — hidden for Viewer role */}
        {!isViewer && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="h-8 w-8 rounded-lg flex items-center justify-center text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] transition-colors relative">
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-white animate-pulse" />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80 p-0 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.3)] flex items-center justify-between">
                <span className="font-semibold text-sm">Notifications</span>
                <div className="flex items-center gap-2">
                  {unreadCount > 0 && (
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-600">{unreadCount} new</span>
                  )}
                  {unreadCount > 0 && (
                    <button
                      onClick={markAllRead}
                      disabled={markingAllRead}
                      className="text-[11px] font-medium text-[hsl(var(--primary))] hover:underline disabled:opacity-50"
                    >
                      {markingAllRead ? "Marking…" : "Mark all read"}
                    </button>
                  )}
                </div>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-[hsl(var(--border))]">
                {notifications.length > 0 ? (
                  notifications.map((n: any) => (
                    <div
                      key={n.id}
                      onClick={() => { if (!n.read) markAsRead(n.id as string); }}
                      className={`p-3 cursor-pointer hover:bg-[hsl(var(--muted)/0.4)] transition-colors ${!n.read ? "bg-[hsl(var(--primary)/0.03)]" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className={`text-xs ${!n.read ? "font-semibold text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]"}`}>{n.title}</p>
                        {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-blue-500 shrink-0 mt-1" />}
                      </div>
                      <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-0.5 line-clamp-2">{n.message}</p>
                      <div className="flex items-center gap-2 mt-1">
                        {n.type && (
                          <span
                            className="text-[10px] font-medium px-1.5 py-0.5 rounded"
                            style={{
                              backgroundColor: `${notificationTypeColor(n.type)}15`,
                              color: notificationTypeColor(n.type),
                            }}
                          >
                            {n.type}
                          </span>
                        )}
                        <span className="text-[10px] text-[hsl(var(--muted-foreground))]">{timeAgo(n.createdAt)}</span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">No notifications.</div>
                )}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* User avatar */}
        {currentUser && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="focus:outline-none" data-tour="profile-menu">
                <Avatar className="h-8 w-8 cursor-pointer ring-2 ring-[hsl(var(--border))]">
                  {avatarSrc && (
                    <AvatarImage src={avatarSrc} alt={currentUser.fullName} className="object-cover" onError={() => setAvatarBroken(true)} />
                  )}
                  <AvatarFallback className="text-xs bg-[hsl(var(--foreground)/0.1)] text-[hsl(var(--foreground))]">
                    {currentUser.initials || getInitials(currentUser.fullName)}
                  </AvatarFallback>
                </Avatar>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <div className="flex items-center gap-3 px-3 py-2.5 border-b border-[hsl(var(--border))]">
                <Avatar className="h-9 w-9 shrink-0">
                  {avatarSrc && (
                    <AvatarImage src={avatarSrc} alt={currentUser.fullName} className="object-cover" onError={() => setAvatarBroken(true)} />
                  )}
                  <AvatarFallback className="text-xs bg-[hsl(var(--foreground)/0.1)] text-[hsl(var(--foreground))]">
                    {currentUser.initials || getInitials(currentUser.fullName)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-[hsl(var(--foreground))] truncate">{currentUser.fullName}</p>
                  <p className="text-xs text-[hsl(var(--muted-foreground))] truncate">{currentUser.email}</p>
                </div>
              </div>
              <DropdownMenuSeparator />
              {/* Replay any tour. Listed individually rather than behind a
                  submenu: four short labels read faster than one that has to
                  be opened to find out what is in it. */}
              {tours.length > 0 && (
                <>
                  <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--muted-foreground))]">
                    Take a tour
                  </DropdownMenuLabel>
                  {tours.map((t) => (
                    <DropdownMenuItem key={t.id} onClick={() => startTour(t.id)} className="gap-2">
                      <Compass className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                      <span className="flex-1">{t.label}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem onClick={() => router.push("/settings")}>Settings</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleLogout} className="text-red-600">Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  );
}
