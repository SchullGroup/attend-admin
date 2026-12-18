"use client";

/**
 * registers.ts — Registers Module
 *
 * All operations use the CLIENT-facing registers API (not admin/stakeholders).
 *
 * Endpoint contract (from swagger — authoritative):
 *   Directory  GET  /api/v1/client/registers            params: status, page, size
 *   Detail     GET  /api/v1/client/registers/{id}
 *   Events     GET  /api/v1/admin/events?registerId={id}
 *   Documents  GET  /api/v1/admin/registers/{id}/documents
 *   Enroll     POST /api/v1/client/registers/enroll
 *   Approve    POST /api/v1/client/registers/{id}/approve
 *   Reject     POST /api/v1/client/registers/{id}/reject     body: { reason? }
 *   Suspend    POST /api/v1/client/registers/{id}/suspend    body: { reason? }
 *   Activate   POST /api/v1/client/registers/{id}/activate
 *   Update     PATCH /api/v1/client/registers/{id}           body: editable metadata subset
 *   Branding   PATCH /api/v1/client/registers/{id}/branding  body: { logoUrl?, brandColor? } — roles: CLIENT_ADMIN, ADMIN
 *
 * Cache roots: ["registers"] / ["register", id]
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { popup } from "@/lib/popup-store";
import { parseAndToastApiError } from "@/lib/api-error";
import {
  RegistersListResponse,
  ClientRegisterDetailResponse,
  RegisterDocumentItem,
  RegisterBranding,
} from "@/types/super-admin";
import { ApiResponse } from "@/types/api";

// ---------------------------------------------------------------------------
// Enroll payload — matches swagger body contract exactly
// ---------------------------------------------------------------------------
export interface EnrollRegisterPayload {
  name:                  string;
  email:                 string;
  rcNumber?:             string | null;
  industry?:             string | null;
  representativeName?:   string;
  representativePhone?:  string;
}

export interface UpdateRegisterPayload {
  name?:                string;
  email?:               string;
  rcNumber?:            string | null;
  industry?:            string | null;
  representativeName?: string | null;
  representativePhone?: string | null;
  website?:             string | null;
  address?:             string | null;
}

// ---------------------------------------------------------------------------
// Query key factory
// ---------------------------------------------------------------------------
export const registerKeys = {
  all:       ["registers"] as const,
  list:      (status: string, page: number, size: number) =>
               ["registers", "list", { status, page, size }] as const,
  directory: (size: number) => ["registers", "directory", { size }] as const,
  detail:    (id: string) => ["register", id] as const,
  events:    (id: string) => ["register", id, "events"] as const,
  documents: (id: string) => ["register", id, "documents"] as const,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeRegisterList(payload: any, page: number, size: number): RegistersListResponse {
  // Some deployments return the page directly while others add one or more
  // `data` envelopes. Unwrap objects only; an array-valued `data` is the list.
  const envelope = payload && typeof payload === "object" ? payload : {};
  let raw = payload;
  while (
    raw?.data != null &&
    !Array.isArray(raw.data) &&
    typeof raw.data === "object" &&
    !raw.registers &&
    !raw.registrars &&
    !raw.stakeholders &&
    !raw.pendingRegisters &&
    !raw.pendingStakeholders &&
    !raw.content
  ) {
    raw = raw.data;
  }

  const registers =
    (Array.isArray(raw) ? raw : undefined)       ??
    raw?.registers                                 ??
    raw?.registrars                                ??
    raw?.stakeholders                              ??
    raw?.pendingRegisters                          ??
    raw?.pendingStakeholders                       ??
    raw?.content                                   ??
    (Array.isArray(raw?.data) ? raw.data : undefined) ??
    [];

  const responsePage = raw?.page ?? raw?.number ?? envelope?.page ?? envelope?.number ?? page;
  const responseSize = raw?.size ?? raw?.pageSize ?? envelope?.size ?? envelope?.pageSize ?? size;
  const totalCount =
    raw?.totalCount ??
    raw?.totalElements ??
    raw?.count ??
    envelope?.totalCount ??
    envelope?.totalElements ??
    envelope?.count ??
    registers.length;
  const totalPages =
    raw?.totalPages ??
    envelope?.totalPages ??
    (responseSize > 0 && totalCount > 0 ? Math.ceil(totalCount / responseSize) : undefined);

  return {
    registrars:  registers,   // backward-compat alias kept for existing consumers
    registers,
    totalCount,
    page:        responsePage,
    size:        responseSize,
    totalPages,
  };
}

async function fetchRegisterPage(status: string, page: number, size: number) {
  const res = await apiClient.get<ApiResponse<any> | any>(
    "/api/v1/client/registers",
    {
      params: {
        page,
        size,
        ...(status ? { status } : {}),
      },
    }
  );
  return normalizeRegisterList(res.data, page, size);
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * Paginated register directory.
 *
 * GET /api/v1/client/registers
 * Params: status (PENDING | ACTIVE | SUSPENDED | REJECTED), page, size
 * Response envelope: data.registers[]
 */
export function useRegisters(status = "", page = 0, size = 50, enabled = true) {
  return useQuery({
    queryKey: registerKeys.list(status, page, size),
    enabled,
    queryFn:  () => fetchRegisterPage(status, page, size),
    staleTime: 30_000,
  });
}

/**
 * Complete register directory used by the All Registers screen.
 *
 * The API is paginated and some deployments cap `size` below the requested
 * value. Fetch every reported page so records after page zero, including
 * pending approvals, are never omitted from the directory or its tabs.
 */
export function useAllRegisters(size = 100, enabled = true) {
  return useQuery({
    queryKey: registerKeys.directory(size),
    enabled,
    queryFn: async () => {
      const firstPage = await fetchRegisterPage("", 0, size);
      const byId = new Map(firstPage.registers.map((register) => [register.id, register]));
      const reportedPages = firstPage.totalPages ?? 1;

      // A hard upper bound prevents an invalid backend page count from causing
      // an unbounded request loop while still allowing very large directories.
      const pageLimit = Math.min(Math.max(reportedPages, 1), 1_000);
      for (let page = 1; page < pageLimit; page += 1) {
        const nextPage = await fetchRegisterPage("", page, size);
        if (nextPage.registers.length === 0) break;
        nextPage.registers.forEach((register) => byId.set(register.id, register));
      }

      const registers = Array.from(byId.values());
      return {
        registrars: registers,
        registers,
        totalCount: Math.max(firstPage.totalCount, registers.length),
        page: 0,
        size: registers.length,
        totalPages: 1,
      } satisfies RegistersListResponse;
    },
    staleTime: 30_000,
  });
}

/**
 * Full register profile — name, email, rcNumber, industry, representativeName,
 * representativePhone, status, enrolledAt, eventCount, events[].
 *
 * GET /api/v1/client/registers/{registerId}
 */
export function useRegisterDetail(id: string) {
  return useQuery({
    queryKey: registerKeys.detail(id),
    queryFn:  async () => {
      const res = await apiClient.get<ApiResponse<ClientRegisterDetailResponse>>(
        `/api/v1/client/registers/${id}`
      );
      return res.data.data;
    },
    enabled:   !!id,
    staleTime: 60_000,
  });
}

/**
 * Events created under this register.
 *
 * GET /api/v1/admin/events?registerId={id}
 * Note: detail response already embeds events[] — this hook is for the
 * dedicated tab which may need independent pagination/refresh.
 */
export function useRegisterEvents(registerId: string) {
  return useQuery({
    queryKey: registerKeys.events(registerId),
    queryFn:  async () => {
      const res = await apiClient.get<ApiResponse<any>>(
        "/api/v1/admin/events",
        { params: { registerId, page: 0, size: 50 } }
      );
      const raw = res.data.data;
      return (raw?.content ?? raw?.events ?? raw?.data ?? []) as any[];
    },
    enabled:   !!registerId,
    staleTime: 30_000,
  });
}

/**
 * Compliance document vault for this register.
 *
 * GET /api/v1/client/documents?registerId={id}
 * (NOT /api/v1/client/documents/filters/registers — that endpoint only returns
 * dropdown filter options { events: [{id, label}] }, not actual documents.)
 * Column contract:
 *   doc.title         — filename string
 *   doc.eventTitle    — meeting scope (default "Global Space Notice" when null)
 *   doc.fileSizeBytes — raw bytes → formatted KB/MB in UI
 *   doc.downloadCount — cumulative download counter
 *   doc.uploadedAt    — ISO timestamp
 */
export function useRegisterDocuments(registerId: string) {
  return useQuery({
    queryKey: registerKeys.documents(registerId),
    queryFn:  async () => {
      const res = await apiClient.get<ApiResponse<any>>(
        `/api/v1/client/documents`,
        { params: { registerId, page: 0, size: 100 } }
      );
      const raw = res.data.data;
      const docs: any[] = raw?.documents ?? raw?.content ?? raw?.data ?? [];
      // Normalize global-vault field names to the RegisterDocumentItem shape.
      return docs.map((d) => ({
        id:            d.id,
        title:         d.title ?? d.originalFilename ?? "Untitled",
        eventTitle:    d.eventTitle ?? d.eventName ?? null,
        fileSizeBytes: d.fileSizeBytes ?? d.sizeBytes ?? 0,
        downloadCount: d.downloadCount ?? 0,
        uploadedAt:    d.uploadedAt,
        fileType:      d.fileType,
        mimeType:      d.mimeType,
        url:           d.url ?? d.fileUrl,
        documentType:  d.documentType ?? d.type,
      })) as RegisterDocumentItem[];
    },
    enabled:   !!registerId,
    staleTime: 60_000,
  });
}

// ---------------------------------------------------------------------------
// Mutations — all invalidate ["registers"] root + ["register", id] on success
// ---------------------------------------------------------------------------

/**
 * Enroll a new register (creates in PENDING status).
 *
 * POST /api/v1/client/registers/enroll
 * Body: { name, email, rcNumber?, industry?, representativeName?, representativePhone? }
 */
export function useEnrollRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: EnrollRegisterPayload) => {
      const res = await apiClient.post<ApiResponse<any>>(
        "/api/v1/client/registers/enroll",
        payload
      );
      return res.data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: registerKeys.all });
      // Deliberately does not tell the user to go and approve it: the enrol
      // page approves immediately after this resolves, and the approval toast
      // is what confirms the organisation is usable.
      popup.success(
        "Register Enrolled",
        "The organisation has been created.",
        2500
      );
    },
    onError: (error: any) =>
      parseAndToastApiError(error, "Enrolment failed. Please verify the details and try again."),
  });
}

/**
 * Approve a PENDING register — sets status to ACTIVE.
 * Events can only be created for ACTIVE registers.
 *
 * POST /api/v1/client/registers/{registerId}/approve
 */
export function useApproveRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await apiClient.post<ApiResponse<any>>(
        `/api/v1/client/registers/${id}/approve`
      );
      return res.data.data;
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: registerKeys.all });
      queryClient.invalidateQueries({ queryKey: registerKeys.detail(id) });
      popup.success("Register Approved", "The organisation is now ACTIVE. Events can be created.", 3000);
    },
    onError: (error: any) =>
      parseAndToastApiError(error, "Approval failed. Please try again."),
  });
}

/**
 * Reject a PENDING register with an optional reason.
 *
 * POST /api/v1/client/registers/{registerId}/reject
 * Body: { reason? }
 */
export function useRejectRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason?: string }) => {
      const res = await apiClient.post<ApiResponse<any>>(
        `/api/v1/client/registers/${id}/reject`,
        reason ? { reason } : {}
      );
      return res.data.data;
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: registerKeys.all });
      queryClient.invalidateQueries({ queryKey: registerKeys.detail(id) });
      popup.success("Register Rejected", "A rejection notice has been recorded.", 3000);
    },
    onError: (error: any) =>
      parseAndToastApiError(error, "Rejection failed. Please try again."),
  });
}

/**
 * Suspend an ACTIVE register — prevents new event creation.
 *
 * POST /api/v1/client/registers/{registerId}/suspend
 * Body: { reason? }
 */
export function useSuspendRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason?: string }) => {
      const res = await apiClient.post<ApiResponse<any>>(
        `/api/v1/client/registers/${id}/suspend`,
        reason ? { reason } : {}
      );
      return res.data.data;
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: registerKeys.all });
      queryClient.invalidateQueries({ queryKey: registerKeys.detail(id) });
      popup.success("Register Suspended", "The organisation has been suspended. No new events can be created.", 3000);
    },
    onError: (error: any) =>
      parseAndToastApiError(error, "Suspension failed. Please try again."),
  });
}

/**
 * Reactivate a SUSPENDED register so events can be created again.
 *
 * POST /api/v1/client/registers/{registerId}/activate
 */
export function useActivateRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await apiClient.post<ApiResponse<any>>(
        `/api/v1/client/registers/${id}/activate`
      );
      return res.data.data;
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: registerKeys.all });
      queryClient.invalidateQueries({ queryKey: registerKeys.detail(id) });
      popup.success("Register Reactivated", "The organisation is ACTIVE again. Events can be created.", 3000);
    },
    onError: (error: any) =>
      parseAndToastApiError(error, "Activation failed. Please try again."),
  });
}

/** Update any subset of register profile fields. Roles: CLIENT_ADMIN only. */
export function useUpdateRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      registerId,
      updates,
    }: {
      registerId: string;
      updates: UpdateRegisterPayload;
    }) => {
      const res = await apiClient.patch<ApiResponse<ClientRegisterDetailResponse>>(
        `/api/v1/client/registers/${registerId}`,
        updates
      );
      return res.data.data;
    },
    onSuccess: (updated, { registerId }) => {
      queryClient.setQueryData(registerKeys.detail(registerId), updated);
      queryClient.invalidateQueries({ queryKey: registerKeys.all });
      popup.success("Register Updated", "Register details have been saved.", 2500);
    },
    onError: (error: any) =>
      parseAndToastApiError(error, "Failed to update register details."),
  });
}

/**
 * Update a register's branding — logo and/or brand colour.
 *
 * PATCH /api/v1/client/registers/{registerId}/branding
 * Body: any subset of { logoUrl, brandColor }.
 *   - `logoUrl: null` clears the logo; omit the key to leave it unchanged.
 *   - `brandColor` can never be cleared — omit the key to leave it unchanged,
 *     or send a valid 6-digit hex (#RRGGBB). Server responds 400 (not 500)
 *     on an invalid hex, with a field message the UI surfaces via
 *     parseAndToastApiError.
 * Roles: CLIENT_ADMIN, ADMIN.
 *
 * Read back everywhere via `branding: { logoUrl, brandColor }` on the
 * register list/detail responses, and inherited live into every event
 * served under this register (client/admin event list/detail, live-room).
 */
export interface UpdateRegisterBrandingPayload {
  logoUrl?:    string | null;
  brandColor?: string;
}

export function useUpdateRegisterBranding() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      registerId,
      ...payload
    }: { registerId: string } & UpdateRegisterBrandingPayload) => {
      const res = await apiClient.patch<ApiResponse<RegisterBranding>>(
        `/api/v1/client/registers/${registerId}/branding`,
        payload
      );
      return res.data.data;
    },
    onSuccess: (_, { registerId }) => {
      // Register list/detail AND every event served under this register embed
      // branding — invalidate broadly (client + super-admin event caches,
      // live-room snapshot) so open event/live views pick up the change too.
      queryClient.invalidateQueries({ queryKey: registerKeys.all });
      queryClient.invalidateQueries({ queryKey: registerKeys.detail(registerId) });
      queryClient.invalidateQueries({ queryKey: ["clientEvents"] });
      queryClient.invalidateQueries({ queryKey: ["live"] });
      queryClient.invalidateQueries({ queryKey: ["super-admin"] });
      popup.success("Branding Updated", "Changes apply across this register's events immediately.", 2500);
    },
    onError: (error: any) =>
      parseAndToastApiError(error, "Failed to update branding. Please try again."),
  });
}

// ---------------------------------------------------------------------------
// Backward-compat alias — useStakeholderEvents is still imported by the
// existing detail page. Delegates to the corrected useRegisterEvents hook.
// ---------------------------------------------------------------------------
export const useStakeholderEvents = useRegisterEvents;

// ---------------------------------------------------------------------------
// Shareholders
// GET    /api/v1/client/registers/{id}/shareholders
// POST   /api/v1/client/registers/{id}/shareholders           (single)
// POST   /api/v1/client/registers/{id}/shareholders/bulk      (CSV batch)
// DELETE /api/v1/client/registers/{id}/shareholders/{sid}
// ---------------------------------------------------------------------------

export interface Shareholder {
  id:         string;
  fullName?:  string;
  firstName?: string;  // legacy compat — some responses still split the name
  lastName?:  string;
  email:      string;
  phone?:     string;
  chn?:       string;   // Central Securities Clearing System Holder Number
  units?:     number;   // Share units owned
  accountNo?: string;   // Registrar account number (new on prod)
  address?:   string;   // Postal / residential address (new on prod)
  status?:    "ACTIVE" | "INACTIVE";
}

/** Shape expected by POST /api/v1/client/registers/{id}/shareholders */
export interface ShareholderUploadItem {
  fullName:  string;
  email:     string;
  phone?:    string;
  chn?:      string;
  units?:    number;
  accountNo?: string;
  address?:  string;
  status?:   "ACTIVE" | "INACTIVE";
}

export interface ShareholderListResponse {
  shareholders:  Shareholder[];
  totalCount:    number;
  page:          number;
  size:          number;
  totalPages:    number;
  /** 12-18: with a search the count stops at 1,000; true means "1,000+". */
  totalCapped?:  boolean;
  /** True on the final page (reliable even when the total is capped). */
  last?:         boolean;
}

export const shareholderKeys = {
  all:  (registerId: string) => ["register", registerId, "shareholders"] as const,
  list: (registerId: string, page: number, size: number, search: string) =>
          ["register", registerId, "shareholders", { page, size, search }] as const,
};

export function useRegisterShareholders(registerId: string, page = 0, size = 50, search = "") {
  const normalizedSearch = search.trim();
  return useQuery({
    queryKey: shareholderKeys.list(registerId, page, size, normalizedSearch),
    queryFn:  async ({ signal }) => {
      const res = await apiClient.get<ApiResponse<ShareholderListResponse>>(
        `/api/v1/client/registers/${registerId}/shareholders`,
        {
          params: { page, size, ...(normalizedSearch ? { search: normalizedSearch } : {}) },
          // Cancel superseded requests when the debounced search changes. This
          // avoids wasting browser/network work and prevents stale large-query
          // responses competing with the latest search.
          signal,
        }
      );
      const raw = (res.data.data ?? (res.data as any)) as any;
      return {
        shareholders: raw?.shareholders ?? raw?.content ?? raw?.data ?? [],
        totalCount:   raw?.totalCount   ?? raw?.totalElements ?? 0,
        page:         raw?.page         ?? page,
        size:         raw?.size         ?? size,
        totalPages:   raw?.totalPages   ?? 1,
        totalCapped:  !!raw?.totalCapped,
        last:         typeof raw?.last === "boolean" ? raw.last : undefined,
      } as ShareholderListResponse;
    },
    enabled:   !!registerId,
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  });
}

/**
 * Single add. There is no separate single-add endpoint — this is the same
 * array endpoint as the CSV path with one row, confirmed by backend 2026-09-18.
 *
 * That matters for error handling: a row the server will not accept comes back
 * as HTTP 200 with `skipped: 1` and an `errors` array, NOT as a 4xx. Reported
 * as success it looks like the shareholder saved when nothing was written. So
 * the skip is converted into a thrown error here, which keeps the form open with
 * the typed values intact instead of clearing it on a phantom success.
 *
 * The documented skip reason is a row with neither email nor phone; our form
 * requires a valid email, so this should be unreachable — it is here because
 * "should be unreachable" is exactly how the last silent failure got in.
 */
const SHAREHOLDER_SKIPPED = "__shareholderSkipped";

export function useAddShareholder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      registerId,
      shareholder,
    }: {
      registerId:  string;
      shareholder: ShareholderUploadItem;
    }) => {
      if (!shareholder.email?.trim() && !shareholder.phone?.trim()) {
        throw Object.assign(new Error("A shareholder needs at least an email address or a phone number."), {
          [SHAREHOLDER_SKIPPED]: true,
        });
      }

      const res = await apiClient.post<ApiResponse<any>>(
        `/api/v1/client/registers/${registerId}/shareholders`,
        { shareholders: [shareholder], replace: false }
      );
      const d = (res.data.data ?? (res.data as any)) as any;

      if ((d?.skipped ?? 0) > 0) {
        const errs: string[] = d?.errors ?? [];
        const detail = errs.length
          ? errs.slice(0, 2).join(" ")
          : "The row needs at least an email address or a phone number.";
        throw Object.assign(new Error(detail), { [SHAREHOLDER_SKIPPED]: true });
      }

      return d;
    },
    onSuccess: (data, { registerId }) => {
      queryClient.invalidateQueries({ queryKey: shareholderKeys.all(registerId) });
      const d = data as any;
      const updated = (d?.updated ?? 0) > 0 && (d?.inserted ?? 0) === 0;
      popup.success(
        updated ? "Shareholder Updated" : "Shareholder Added",
        updated
          ? "An existing shareholder matched, so their record was updated."
          : "The shareholder has been enrolled.",
        2500
      );
    },
    onError: (error: any) => {
      if (error?.[SHAREHOLDER_SKIPPED]) {
        popup.error("Shareholder Not Saved", error.message);
        return;
      }
      parseAndToastApiError(error, "Failed to add shareholder.");
    },
  });
}

export function useBulkAddShareholders() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      registerId,
      shareholders,
      replace = false,
    }: {
      registerId:   string;
      shareholders: ShareholderUploadItem[];
      replace?:     boolean;
    }) => {
      const res = await apiClient.post<ApiResponse<any>>(
        `/api/v1/client/registers/${registerId}/shareholders`,
        { shareholders, replace }
      );
      return (res.data.data ?? (res.data as any));
    },
    onSuccess: (data, { registerId, shareholders }) => {
      queryClient.invalidateQueries({ queryKey: shareholderKeys.all(registerId) });
      const d = data as any;
      // New response shape (AGM milestone #3): inserted/updated/skipped +
      // per-row errors. Rows with neither email NOR phone are skipped
      // server-side instead of saved contactless.
      if (d?.inserted != null || d?.updated != null || d?.skipped != null) {
        const parts = [
          d?.inserted ? `${d.inserted} added` : null,
          d?.updated  ? `${d.updated} updated` : null,
        ].filter(Boolean).join(", ") || "No changes";
        if ((d?.skipped ?? 0) > 0) {
          const errs: string[] = d?.errors ?? [];
          const detail = errs.slice(0, 3).join(" ") + (errs.length > 3 ? ` (+${errs.length - 3} more)` : "");
          popup.error(
            `Imported with ${d.skipped} row${d.skipped > 1 ? "s" : ""} skipped`,
            `${parts}. Skipped rows need at least an email or phone. ${detail}`,
          );
        } else {
          popup.success("Shareholders Imported", `${parts}.`, 3000);
        }
      } else {
        // Legacy response fallback
        const count = d?.count ?? d?.imported ?? shareholders.length;
        popup.success("Shareholders Imported", `${count} shareholders added successfully.`, 3000);
      }
    },
    onError: (error: any) => parseAndToastApiError(error, "Bulk import failed."),
  });
}

/** Shape accepted by PATCH .../shareholders/{shareholderId} — all fields optional, send only what changed. */
export interface ShareholderUpdatePayload {
  fullName?: string;
  chn?:      string;
  email?:    string;
  phone?:    string;
  // No `units`: share units are never edited by hand. They change only through a register upload (2026-12-15).
  accountNo?: string;
  address?:  string;
  status?:   "ACTIVE" | "INACTIVE";
}

export function useUpdateShareholder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      registerId,
      shareholderId,
      updates,
    }: {
      registerId:    string;
      shareholderId: string;
      updates:       ShareholderUpdatePayload;
    }) => {
      const res = await apiClient.patch<ApiResponse<Shareholder>>(
        `/api/v1/client/registers/${registerId}/shareholders/${shareholderId}`,
        updates
      );
      return (res.data.data ?? (res.data as any)) as Shareholder;
    },
    onSuccess: (_, { registerId }) => {
      queryClient.invalidateQueries({ queryKey: shareholderKeys.all(registerId) });
      popup.success("Shareholder Updated", "Changes have been saved.", 2500);
    },
    // 409 = CHN collision with another shareholder in the same register
    onError: (error: any) => parseAndToastApiError(error, "Failed to update shareholder."),
  });
}

export function useDeleteShareholder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ registerId, shareholderId }: { registerId: string; shareholderId: string }) => {
      await apiClient.delete(`/api/v1/client/registers/${registerId}/shareholders/${shareholderId}`);
    },
    onSuccess: (_, { registerId }) => {
      queryClient.invalidateQueries({ queryKey: shareholderKeys.all(registerId) });
      popup.success("Shareholder Removed", "Shareholder has been removed from the register.", 2500);
    },
    onError: (error: any) => parseAndToastApiError(error, "Failed to remove shareholder."),
  });
}

/** Delete multiple shareholders through the existing per-record endpoint. */
export function useBulkDeleteShareholders() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      registerId,
      shareholderIds,
    }: {
      registerId: string;
      shareholderIds: string[];
    }) => {
      const results = await Promise.allSettled(
        shareholderIds.map((shareholderId) =>
          apiClient.delete(`/api/v1/client/registers/${registerId}/shareholders/${shareholderId}`)
        )
      );
      const deletedIds = shareholderIds.filter((_, index) => results[index]?.status === "fulfilled");
      const failedIds = shareholderIds.filter((_, index) => results[index]?.status === "rejected");
      return { deletedIds, failedIds };
    },
    onSuccess: ({ deletedIds, failedIds }, { registerId }) => {
      queryClient.invalidateQueries({ queryKey: shareholderKeys.all(registerId) });
      if (failedIds.length > 0) {
        popup.error(
          "Bulk Delete Incomplete",
          `${deletedIds.length} shareholder${deletedIds.length === 1 ? " was" : "s were"} deleted, but ${failedIds.length} could not be deleted. The failed rows remain selected.`,
          5000
        );
        return;
      }
      popup.success(
        "Shareholders Deleted",
        `${deletedIds.length} shareholder${deletedIds.length === 1 ? " has" : "s have"} been removed.`,
        2500
      );
    },
    onError: (error: any) => parseAndToastApiError(error, "Failed to delete the selected shareholders."),
  });
}
