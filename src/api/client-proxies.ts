"use client";

/**
 * client-proxies.ts — Proxy dashboard & reporting (AGM milestone #5)
 *
 *   GET   /api/v1/client/votes/{eventId}/proxies?search=&status=&page=&size=
 *         Roles: CLIENT_ADMIN / ADMIN / EVENT_MANAGER / VIEWER (read-only)
 *   PATCH /api/v1/client/votes/{eventId}/proxies/{proxyId}/attended
 *         Roles: CLIENT_ADMIN / ADMIN only
 *
 * Paper proxy forms (2026-11-20) — entered by staff for shareholders with no
 * Attend account. CLIENT_ADMIN / ADMIN / EVENT_MANAGER write; VIEWER reads.
 *   POST   …/proxies                      enter a form (409 PROXY_EXISTS)
 *   PUT    …/proxies/{proxyId}            correct a form (replaces every field)
 *   DELETE …/proxies/{proxyId}            remove a form
 *   GET    …/proxies/export               proxy register .xlsx
 * A form counts in the main quorum straight away, and as checked in once the
 * event is LIVE. A form supersedes an app proxy for the same holding.
 *
 * Notes from the backend handoff:
 * - status is only ever PENDING or ATTENDED in practice today; ACCEPTED is
 *   modeled for a future confirmation flow — don't build UI that assumes
 *   it's reachable.
 * - Marking attended does NOT adjust offline vote totals — that stays a
 *   separate manual admin action on the resolution cards.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { popup } from "@/lib/popup-store";
import { parseAndToastApiError } from "@/lib/api-error";
import { ApiResponse } from "@/types/api";

export type ProxyStatus = "PENDING" | "ACCEPTED" | "ATTENDED" | "SUPERSEDED";
export type ProxySource = "APP" | "FORM";
export type ProxyType   = "CHAIRMAN" | "NAMED";

/** One resolution's vote for the holding behind a proxy (12-18), for the register's Votes column. */
export interface ProxyRowVote {
  resolutionId: string;
  order:        number;
  choice?:      VoteChoice | null;
  /** Who cast it: the proxy (paper form / app proxy) or the shareholder themselves. */
  votedBy?:     "PROXY" | "HOLDER" | null;
  /** Resolution status, so a missing vote on a closed one reads differently. */
  status?:      string;
  /** 12-18: ORDINARY / SPECIAL / CANDIDATE. A poll has choice null and one entry per nominee. */
  type?:        string;
  candidates?:  { candidateId: string; name: string; choice?: VoteChoice | null; votedBy?: "PROXY" | "HOLDER" | null }[];
}

export interface EventProxy {
  id:                string;
  grantorName:       string;
  grantorEmail?:     string;
  proxyName:         string;
  proxyEmail?:       string;
  proxyPhone?:       string;
  status:            ProxyStatus;
  sharesRepresented?: number;
  assignedAt?:       string;
  attendedAt?:       string | null;
  /**
   * Virtual proxy code (AGM handoff #10) — a random 10-digit code the proxy
   * holder enters as a guest to self-service cast this vote. Backend confirmed
   * this on the *create*-proxy-assignment response; not confirmed on this list
   * endpoint yet, so it's optional here and only rendered when actually present.
   */
  proxyCode?:        string;
  // ── paper proxy forms (2026-11-20) ──
  source:            ProxySource;
  proxyType?:        ProxyType;
  shareholderId?:    string;
  chn?:              string | null;
  units?:            number | null;
  formReference?:    string | null;
  notes?:            string | null;
  enteredBy?:        string | null;
  enteredAt?:        string | null;
  editedBy?:         string | null;
  editedAt?:         string | null;
  supersededAt?:     string | null;
  /** How quorum counts the holding (2026-11-23). REGISTERED / WALK_IN = the holder covers it; the form is on file but adds nothing. */
  countedVia?:       "REGISTERED" | "WALK_IN" | "PROXY" | null;
  /** Resolutions the holder voted on themselves — the proxy can't vote those. */
  holderVotedResolutions?: number | null;
  /** Which proxy holder this row belongs to (same key as proxyHolders[].key). */
  proxyHolderKey?:   string | null;
  /** Per-resolution vote status for this form's holding (12-18). Absent on older backends. */
  votes?:            ProxyRowVote[];
}

export interface ProxyTab {
  key:   string;
  label: string;
  count: number;
}

/** Per proxy holder rundown (requested from backend 2026-12-02). Counts only forms that add to quorum. */
export interface ProxyHolderTotal {
  /** CHAIRMAN, or the named proxy's key e:<email> / p:<phone> / n:<name> (2026-12-08). */
  key?:           string;
  proxyName:      string;
  proxyType?:     ProxyType;
  forms:          number;       // forms that count (countedVia PROXY)
  shares:         number;       // units those forms represent
  formsOnFile?:   number;       // forms the holder covers themselves — not counted
  sharesOnFile?:  number;
}

export interface ProxyListResponse {
  eventId:    string;
  eventTitle: string;
  summary:    { total: number; pending: number; accepted: number; attended: number; superseded?: number; forms?: number };
  tabs:       ProxyTab[];
  totalCount: number;
  page:       number;
  size:       number;
  proxies:    EventProxy[];
  /** Server-side totals per proxy holder across the WHOLE event (not just this page), when available. */
  proxyHolders?: ProxyHolderTotal[] | null;
}

function normalize(raw: any): ProxyListResponse {
  const proxies: EventProxy[] = (raw?.proxies ?? raw?.content ?? raw?.items ?? []).map((p: any) => ({
    id:                String(p?.id ?? ""),
    grantorName:       p?.grantorName ?? "",
    grantorEmail:      p?.grantorEmail ?? undefined,
    proxyName:         p?.proxyName ?? "",
    proxyEmail:        p?.proxyEmail ?? undefined,
    proxyPhone:        p?.proxyPhone ?? undefined,
    status:            (String(p?.status ?? "PENDING").toUpperCase() as ProxyStatus),
    sharesRepresented: p?.sharesRepresented ?? undefined,
    assignedAt:        p?.assignedAt ?? undefined,
    attendedAt:        p?.attendedAt ?? null,
    proxyCode:         p?.proxyCode ?? undefined,
    source:            (String(p?.source ?? "APP").toUpperCase() as ProxySource),
    proxyType:         p?.proxyType ?? undefined,
    shareholderId:     p?.shareholderId ?? undefined,
    chn:               p?.chn ?? null,
    units:             p?.units ?? null,
    formReference:     p?.formReference ?? null,
    notes:             p?.notes ?? null,
    enteredBy:         p?.enteredBy ?? null,
    enteredAt:         p?.enteredAt ?? null,
    editedBy:          p?.editedBy ?? null,
    editedAt:          p?.editedAt ?? null,
    supersededAt:      p?.supersededAt ?? null,
    countedVia:        p?.countedVia ?? null,
    holderVotedResolutions: p?.holderVotedResolutions ?? null,
    proxyHolderKey:    p?.proxyHolderKey ?? null,
    votes:             Array.isArray(p?.votes) ? p.votes : undefined,
  }));
  return {
    eventId:    raw?.eventId ?? "",
    eventTitle: raw?.eventTitle ?? "",
    summary:    raw?.summary ?? { total: proxies.length, pending: 0, accepted: 0, attended: 0 },
    tabs:       raw?.tabs ?? [],
    totalCount: raw?.totalCount ?? raw?.totalElements ?? proxies.length,
    page:       raw?.page ?? 0,
    size:       raw?.size ?? proxies.length,
    proxies,
    // 12-18: sent on page 0 only, `null` on later pages. Keep null distinct from "not supported" (undefined).
    proxyHolders: Array.isArray(raw?.proxyHolders) ? raw.proxyHolders : raw?.proxyHolders === null ? null : undefined,
  };
}

export const proxyKeys = {
  list: (eventId: string, search: string, status: string, page: number, size: number, source = "") =>
    ["proxies", "list", eventId, { search, status, page, size, source }] as const,
};

export function useEventProxies(
  eventId: string | null | undefined,
  { search = "", status = "", page = 0, size = 20, source = "", voted = "", enabled = true }:
    { search?: string; status?: string; page?: number; size?: number; source?: string;
      /** 12-18: "YES" = a vote on every open/closed resolution, "NO" = missing at least one. */
      voted?: string; enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [...proxyKeys.list(eventId ?? "", search, status, page, size, source), voted],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (status && status !== "ALL") params.set("status", status);
      if (source) params.set("source", source);
      if (voted) params.set("voted", voted);
      params.set("page", String(page));
      params.set("size", String(size));
      const res = await apiClient.get<ApiResponse<any>>(
        `/api/v1/client/votes/${eventId}/proxies?${params.toString()}`
      );
      return normalize(res.data.data);
    },
    enabled: !!eventId && enabled,
    staleTime: 10_000,
    placeholderData: (prev) => prev, // keep the table stable while refetching
  });
}

export function useMarkProxyAttended() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, proxyId }: { eventId: string; proxyId: string }) => {
      const res = await apiClient.patch<ApiResponse<any>>(
        `/api/v1/client/votes/${eventId}/proxies/${proxyId}/attended`, {}
      );
      return res.data.data;
    },
    onSuccess: () => {
      // Invalidate every cached page/filter combination for proxies
      queryClient.invalidateQueries({ queryKey: ["proxies", "list"] });
      popup.success(
        "Proxy Marked Attended",
        "Note: this does not adjust offline vote totals — record those on the resolution if needed.",
        3500
      );
    },
    onError: (e) => parseAndToastApiError(e, "Failed to mark proxy as attended."),
  });
}

/**
 * DELETE /api/v1/client/votes/{eventId}/proxies/{proxyId}/attended (2026-11-11)
 * Undo "Mark Attended" — back to PENDING, attendedAt cleared, their shares leave
 * quorum straight away. Votes already cast are not touched. Safe to repeat.
 */
export function useUnmarkProxyAttended() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, proxyId }: { eventId: string; proxyId: string }) => {
      const res = await apiClient.delete<ApiResponse<any>>(
        `/api/v1/client/votes/${eventId}/proxies/${proxyId}/attended`
      );
      return res.data.data;
    },
    onSuccess: (_d, { eventId }) => {
      queryClient.invalidateQueries({ queryKey: ["proxies", "list"] });
      queryClient.invalidateQueries({ queryKey: ["live", "detail", eventId] });
      popup.success("Attendance Undone", "The proxy is no longer marked as attended. Their shares no longer count toward quorum.", 3000);
    },
    onError: (e) => parseAndToastApiError(e, "Failed to undo the proxy's attendance."),
  });
}

// ---------------------------------------------------------------------------
// Bulk in-person proxy vote upload (AGM handoff #10)
//
//   POST /api/v1/client/votes/{eventId}/proxy-votes   (CLIENT_ADMIN / ADMIN)
//
// Each row upserts a Vote attributed to the *grantor* (the shareholder who
// assigned a proxy — referrerEmail), flows through the same tallying as a
// self-cast vote, and marks that grantor's ProxyAssignment ATTENDED. Once
// recorded, the grantor's own later vote attempt on that resolution/candidate
// is rejected (409) — proxy precedence.
// ---------------------------------------------------------------------------

export interface ProxyVoteInput {
  /** The grantor's (shareholder's) email — not the proxy holder's. */
  referrerEmail: string;
  resolutionId:  string;
  /** Only for CANDIDATE-type resolutions (F8) — omit for STANDARD. */
  candidateId?:  string;
  choice:        "FOR" | "AGAINST" | "ABSTAIN";
}

export interface ProxyVoteUploadResult {
  recorded:          number;
  skipped:           number;
  referrersNotified: number;
  errors:            string[];
}

export function useUploadProxyVotes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      eventId,
      proxyVotes,
    }: {
      eventId:    string;
      proxyVotes: ProxyVoteInput[];
    }) => {
      const res = await apiClient.post<ApiResponse<ProxyVoteUploadResult>>(
        `/api/v1/client/votes/${eventId}/proxy-votes`,
        { proxyVotes }
      );
      return res.data.data;
    },
    onSuccess: (data, { eventId }) => {
      queryClient.invalidateQueries({ queryKey: ["proxies", "list"] });
      queryClient.invalidateQueries({ queryKey: ["clientVotes", "results", eventId] });
      const recorded = data?.recorded ?? 0;
      const skipped  = data?.skipped ?? 0;
      // Rows for a holding that already has a counted vote are skipped, not
      // overwritten (2026-11-23) — say why, so staff don't re-upload them.
      const reasons  = (data?.errors ?? []).slice(0, 3).join(" ");
      const more     = (data?.errors?.length ?? 0) > 3 ? ` …and ${(data!.errors.length - 3)} more.` : "";
      popup.success(
        "Proxy Votes Recorded",
        `${recorded} vote${recorded === 1 ? "" : "s"} recorded${skipped ? ` · ${skipped} skipped` : ""}.` +
          (skipped && reasons ? ` ${reasons}${more}` : ""),
        skipped ? 8000 : 3500
      );
    },
    onError: (e) => parseAndToastApiError(e, "Failed to upload proxy votes."),
  });
}

// ---------------------------------------------------------------------------
// Paper proxy forms (2026-11-20)
// ---------------------------------------------------------------------------

/** What staff call the Chairman proxy on screen (the backend stores "Chairman of the meeting"). */
export const CHAIRMAN_LABEL = "The Chairman";

/** Display name for a proxy holder: the Chairman always reads "The Chairman". */
export function proxyDisplayName(p: { proxyType?: string | null; proxyName?: string | null }) {
  if (p.proxyType === "CHAIRMAN" || /^chairman of the meeting$/i.test((p.proxyName ?? "").trim())) return CHAIRMAN_LABEL;
  return p.proxyName ?? "";
}

export interface ProxyFormInput {
  shareholderId:  string;
  proxyType:      ProxyType;
  proxy?:         { fullName: string; email?: string; phone?: string };
  formReference?: string;
  notes?:         string;
}

export interface ProxyFormSaved {
  message?:   string;
  proxy:      EventProxy;
  superseded: { proxyId: string; proxyName: string; source: "APP" } | null;
}

function cleanForm(body: ProxyFormInput) {
  const opt = (v?: string) => (v && v.trim() ? v.trim() : undefined);
  return {
    shareholderId: body.shareholderId,
    proxyType:     body.proxyType,
    proxy: body.proxyType === "NAMED" && body.proxy
      ? { fullName: body.proxy.fullName.trim(), email: opt(body.proxy.email)?.toLowerCase(), phone: opt(body.proxy.phone) }
      : undefined,
    formReference: opt(body.formReference),
    notes:         opt(body.notes),
  };
}

/** Create (no proxyId) or correct (with proxyId) a paper proxy form. Errors are left to the caller (409 PROXY_EXISTS carries data.proxy). */
export function useSaveProxyForm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, proxyId, body }: { eventId: string; proxyId?: string; body: ProxyFormInput }): Promise<ProxyFormSaved> => {
      const url = `/api/v1/client/votes/${eventId}/proxies${proxyId ? `/${proxyId}` : ""}`;
      const res = proxyId
        ? await apiClient.put<ApiResponse<any>>(url, cleanForm(body))
        : await apiClient.post<ApiResponse<any>>(url, cleanForm(body));
      const d = (res.data as any)?.data ?? {};
      return {
        message:    (res.data as any)?.message,
        proxy:      normalize({ proxies: [d.proxy ?? d] }).proxies[0],
        superseded: d.superseded ?? null,
      };
    },
    onSettled: (_d, _e, { eventId }) => {
      queryClient.invalidateQueries({ queryKey: ["proxies", "list"] });
      queryClient.invalidateQueries({ queryKey: ["live", "detail", eventId] });
    },
  });
}

export function useDeleteProxyForm() {
  const queryClient = useQueryClient();
  return useMutation({
    /** withVotes (12-10): also remove the votes entered from this form, only allowed while none of them is on a closed resolution. */
    mutationFn: async ({ eventId, proxyId, withVotes }: { eventId: string; proxyId: string; withVotes?: boolean }) => {
      const res = await apiClient.delete(`/api/v1/client/votes/${eventId}/proxies/${proxyId}`, withVotes ? { params: { withVotes: true } } : undefined);
      const d = res?.data?.data ?? res?.data;
      return { votesRemoved: Number(d?.votesRemoved ?? 0) };
    },
    onSuccess: (r, { eventId }) => {
      queryClient.invalidateQueries({ queryKey: ["proxies", "list"] });
      queryClient.invalidateQueries({ queryKey: formVotesKeys.all(eventId) });
      queryClient.invalidateQueries({ queryKey: ["clientVotes", "results", eventId] });
      queryClient.invalidateQueries({ queryKey: ["live", "detail", eventId] });
      popup.success(
        "Proxy Form Removed",
        r.votesRemoved
          ? `The form and its ${r.votesRemoved} vote${r.votesRemoved === 1 ? "" : "s"} were removed.`
          : "Its shares no longer count toward quorum through this form.",
        2500,
      );
    },
    // Plain delete: PROXY_FORM_HAS_VOTES is handled by the caller (offers "Remove form and votes").
    // withVotes: a 409 here means a vote was counted on a closed resolution; the backend message names it.
    onError: (e: any, { withVotes }) => {
      if (!withVotes && e?.response?.data?.code === "PROXY_FORM_HAS_VOTES") return;
      parseAndToastApiError(e, "Failed to remove the proxy form.");
    },
  });
}

// ---------------------------------------------------------------------------
// CSV import of paper proxy forms (backend 2026-12-18)
//   POST …/proxies/forms/import?dryRun=true|false&update=false   multipart file
//   GET  …/proxies/forms/import/template                        text/csv
// ---------------------------------------------------------------------------

export interface ImportCodeMessage { code: string; message?: string }
export interface ProxyImportRow {
  row:       number;
  chn?:      string;
  status:    "CREATED" | "UPDATED" | "SKIPPED" | string;
  proxyId?:  string;
  code?:     string;
  message?:  string;
  warnings?: ImportCodeMessage[];
}
export interface ProxyImportResult {
  dryRun:        boolean;
  rows:          number;
  created:       number;
  updated:       number;
  skipped:       number;
  votesRecorded: number;
  results:       ProxyImportRow[];
}

export function useImportProxyForms() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, file, dryRun, update }: { eventId: string; file: File; dryRun: boolean; update: boolean }) => {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiClient.post(`/api/v1/client/votes/${eventId}/proxies/forms/import`, fd, {
        params: { dryRun, update },
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 5 * 60 * 1000, // big files: let the server finish
      });
      return ((res.data as any)?.data ?? res.data) as ProxyImportResult;
    },
    onSuccess: (r, { eventId }) => {
      if (r.dryRun) return;
      qc.invalidateQueries({ queryKey: ["proxies", "list"] });
      qc.invalidateQueries({ queryKey: formVotesKeys.all(eventId) });
      qc.invalidateQueries({ queryKey: ["clientVotes", "results", eventId] });
      qc.invalidateQueries({ queryKey: ["live", "detail", eventId] });
    },
  });
}

export async function downloadProxyImportTemplate(eventId: string) {
  try {
    const res = await apiClient.get<Blob>(`/api/v1/client/votes/${eventId}/proxies/forms/import/template`, { responseType: "blob" });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = url; a.download = `proxy-forms-template.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    parseAndToastApiError(e, "Couldn't download the template.");
  }
}

export async function exportProxyRegister(eventId: string) {
  try {
    const res = await apiClient.get<Blob>(`/api/v1/client/votes/${eventId}/proxies/export`, { responseType: "blob" });
    const cd: string | undefined = (res.headers as any)["content-disposition"];
    const encoded = cd?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const plain   = cd?.match(/filename="?([^";]+)"?/i)?.[1];
    const filename = decodeURIComponent(encoded ?? plain ?? `proxy-register-${eventId}.xlsx`);
    const url = URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    parseAndToastApiError(e, "Couldn't export the proxy register.");
  }
}

// ---------------------------------------------------------------------------
// Paper-form proxy votes (2026-12-08) — staff enter the votes on the forms.
//   GET    …/proxies/form-votes?proxyHolder=&search=&status=&page=&size=
//   POST   …/proxies/form-votes   { proxyHolder, resolutionIds, defaultChoice, overrides, replaceExisting }
//   PUT    …/proxies/{proxyId}/votes/{resolutionId}   { choice }
//   DELETE …/proxies/{proxyId}/votes/{resolutionId}
// OPEN resolutions only; STANDARD resolutions only (candidate polls not in this round).
// One counted vote per holding per resolution: a holder's own vote locks the cell.
// GET: all roles. Writes: CLIENT_ADMIN / ADMIN / EVENT_MANAGER.
// ---------------------------------------------------------------------------

export type VoteChoice = "FOR" | "AGAINST" | "ABSTAIN";
export type FormVoteCellStatus =
  | "COUNTED" | "NOT_RECORDED" | "LOCKED_HOLDER_VOTED" | "RESOLUTION_CLOSED"
  | "HOLDING_NOT_ON_REGISTER" | "NOT_COUNTED_VIA_PROXY";

export interface FormVoteCell {
  status:       FormVoteCellStatus;
  choice?:      VoteChoice;
  recordedAt?:  string;
  recordedBy?:  string;
  holderChoice?: VoteChoice;
  votedBy?:     "HOLDER" | "PROXY";
}

export interface FormVotesResolution {
  id: string; order: number; title: string; status: string; type?: string;
  /** 12-10: proxy-form votes can be entered now (before opening too, until it closes). Older backend: absent → OPEN only. */
  acceptsProxyVotes?: boolean;
  /** 12-18: candidate polls are listed with their nominees (order counts from 1). Cells keyed "<resolutionId>:<candidateId>". */
  candidates?: { id: string; name: string; order?: number }[];
}
/** Can staff enter paper-form votes on this resolution right now? */
export const acceptsFormVotes = (r?: FormVotesResolution) =>
  !!r && (r.acceptsProxyVotes ?? r.status?.toUpperCase() === "OPEN");

export interface FormVotesRow {
  proxyId:        string;
  shareholderId?: string;
  holderName:     string;
  chn?:           string | null;
  units?:         number | null;
  formReference?: string | null;
  countedVia?:    string | null;
  /** 12-18: paper form, or an app / website proxy to the Chairman (one row per holding it covers). */
  source?:        "FORM" | "APP" | string | null;
  /** The form's proxy holder (12-18): shown when listing ALL paper forms at once. */
  proxyName?:     string | null;
  proxyType?:     "CHAIRMAN" | "NAMED" | string | null;
  votes:          Record<string, FormVoteCell>;
}

/** proxyHolder value meaning "every paper form, whoever the proxy is" (backend 12-18). */
export const ALL_FORMS_KEY = "ALL";

export interface FormVotesTotals { for: number; against: number; abstain: number; notRecorded: number; locked: number }

export interface FormVotesResponse {
  proxyHolder:   { key: string; name: string; type: ProxyType };
  resolutions:   FormVotesResolution[];
  forms:         FormVotesRow[];
  totalElements: number;
  page:          number;
  size:          number;
  totals:        Record<string, FormVotesTotals>;
}

export type FormVotesFilter = "" | "HAS_EXCEPTION" | "NOT_RECORDED" | "LOCKED_HOLDER_VOTED";

export const formVotesKeys = {
  all:  (eventId: string) => ["proxies", "form-votes", eventId] as const,
  grid: (eventId: string, holder: string, search: string, status: string, page: number) =>
    ["proxies", "form-votes", eventId, holder, { search, status, page }] as const,
};

export function useProxyFormVotes(
  eventId: string, proxyHolder: string | null,
  { search = "", status = "", page = 0, size = 50 }: { search?: string; status?: FormVotesFilter; page?: number; size?: number } = {},
) {
  const q = search.trim().length >= 2 ? search.trim() : "";
  return useQuery({
    queryKey: formVotesKeys.grid(eventId, proxyHolder ?? "", q, status, page),
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<FormVotesResponse>>(`/api/v1/client/votes/${eventId}/proxies/form-votes`, {
        params: { proxyHolder, page, size, ...(q ? { search: q } : {}), ...(status ? { status } : {}) },
      });
      const d: any = res.data.data ?? res.data;
      return {
        ...d,
        resolutions: [...(d?.resolutions ?? [])].sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0)),
        forms: d?.forms ?? [],
        totals: d?.totals ?? {},
      } as FormVotesResponse;
    },
    enabled: !!eventId && !!proxyHolder,
    placeholderData: (prev) => prev,
  });
}

function afterVoteChange(qc: ReturnType<typeof useQueryClient>, eventId: string) {
  qc.invalidateQueries({ queryKey: formVotesKeys.all(eventId) });
  qc.invalidateQueries({ queryKey: ["proxies", "list"] });
  qc.invalidateQueries({ queryKey: ["clientVotes", "results", eventId] });
  qc.invalidateQueries({ queryKey: ["live", "detail", eventId] });
}

export interface FormVotesSaveResult {
  recorded: number; changed: number; unchanged: number;
  skipped: { proxyId: string; resolutionId: string; reason: string; votedBy?: string }[];
}

export function useSaveProxyFormVotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, body }: {
      eventId: string;
      body: { proxyHolder: string; resolutionIds?: string[]; defaultChoice?: VoteChoice;
              overrides?: { proxyId: string; resolutionId: string; choice: VoteChoice }[]; replaceExisting?: boolean };
    }) => {
      const res = await apiClient.post<ApiResponse<FormVotesSaveResult>>(`/api/v1/client/votes/${eventId}/proxies/form-votes`, body);
      const d: any = res.data.data ?? res.data;
      return { recorded: d?.recorded ?? 0, changed: d?.changed ?? 0, unchanged: d?.unchanged ?? 0, skipped: d?.skipped ?? [] } as FormVotesSaveResult;
    },
    onSettled: (_d, _e, { eventId }) => afterVoteChange(qc, eventId),
  });
}

/** One cell: a resolution, or one nominee of a candidate poll; app proxies covering several holdings need shareholderId. */
interface FormVoteTarget { eventId: string; proxyId: string; resolutionId: string; candidateId?: string; shareholderId?: string }
const formVotePath = ({ eventId, proxyId, resolutionId, candidateId }: FormVoteTarget) =>
  `/api/v1/client/votes/${eventId}/proxies/${proxyId}/votes/${resolutionId}${candidateId ? `/candidates/${candidateId}` : ""}`;
const formVoteParams = ({ shareholderId }: FormVoteTarget) => (shareholderId ? { params: { shareholderId } } : undefined);

export function useSetProxyFormVote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (t: FormVoteTarget & { choice: VoteChoice }) => {
      const res = await apiClient.put<ApiResponse<any>>(formVotePath(t), { choice: t.choice }, formVoteParams(t));
      return (res.data.data ?? res.data) as { result: "RECORDED" | "CHANGED" | "UNCHANGED" };
    },
    onSettled: (_d, _e, { eventId }) => afterVoteChange(qc, eventId),
  });
}

export function useDeleteProxyFormVote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (t: FormVoteTarget) => {
      await apiClient.delete(formVotePath(t), formVoteParams(t));
    },
    onSettled: (_d, _e, { eventId }) => afterVoteChange(qc, eventId),
  });
}

/** Plain words for the skip reasons the save returns. */
export const FORM_VOTE_SKIP_LABEL: Record<string, string> = {
  HOLDING_ALREADY_VOTED:        "the shareholder already voted themselves",
  RESOLUTION_NOT_OPEN:          "the resolution isn't open",
  RESOLUTION_CLOSED:            "voting on the resolution has closed",
  CANDIDATE_ID_REQUIRED:        "a nominee must be chosen on a candidate poll",
  NOT_A_FORM:                   "this proxy votes for itself in the app",
  EVENT_ENDED:                  "the meeting has ended",
  NOT_COUNTED_VIA_PROXY:        "the shareholder registered or walked in, so votes themselves",
  HOLDING_NOT_ON_REGISTER:      "the holding is no longer on the register",
  CANDIDATE_POLL_NOT_SUPPORTED: "candidate polls aren't supported here yet",
  PROXY_FORM_NOT_FOUND:         "the form isn't one of this proxy's",
};
