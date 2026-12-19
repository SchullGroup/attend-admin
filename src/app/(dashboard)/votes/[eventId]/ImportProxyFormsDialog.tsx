"use client";

/**
 * Import paper proxy forms from a CSV (backend 2026-12-18).
 *
 * For AGMs where hundreds of shareholders send forms naming their own proxies:
 *   1. download the template (has a vote_<n> column per resolution),
 *   2. upload → dry run: nothing saved, every row checked,
 *   3. review problems, then Import saves the valid rows (and their votes).
 * Invalid rows are skipped, not the whole file.
 */

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Upload, Download, Loader2, FileSpreadsheet, AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  useImportProxyForms, downloadProxyImportTemplate,
  type ProxyImportResult, type ProxyImportRow,
} from "@/api/client-proxies";

const CODE_LABEL: Record<string, string> = {
  HOLDING_NOT_FOUND:     "CHN not found on the register (or the holding isn't active)",
  PROXY_EXISTS:          "This shareholder already has a proxy form",
  INVALID_PROXY:         "Proxy name, email or phone is missing or invalid",
  INVALID_CHOICE:        "A vote isn't For, Against, Abstain or blank",
  INVALID_FIELD:         "Form reference or notes too long",
  DUPLICATE_IN_FILE:     "This CHN appears more than once in the file",
  HOLDER_REGISTERED:     "Shareholder registered or walked in, so this form won't count",
  NAME_MISMATCH:         "Name doesn't match the register",
  RESOLUTION_CLOSED:     "Vote not recorded: the resolution has closed",
  HOLDING_ALREADY_VOTED: "Vote not recorded: the shareholder already voted",
  NOT_COUNTED_VIA_PROXY: "Vote not recorded: the shareholder votes themselves",
  EVENT_ENDED:           "Vote not recorded: the meeting has ended",
};
const fmt = (n?: number) => Number(n ?? 0).toLocaleString("en-NG");

type Step = "pick" | "preview" | "done";

export function ImportProxyFormsDialog({ eventId, open, onOpenChange }: {
  eventId: string; open: boolean; onOpenChange: (o: boolean) => void;
}) {
  const imp = useImportProxyForms();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [update, setUpdate] = useState(false);
  const [step, setStep] = useState<Step>("pick");
  const [result, setResult] = useState<ProxyImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setFile(null); setUpdate(false); setStep("pick"); setResult(null); setError(null); }
  }, [open]);

  function run(dryRun: boolean) {
    if (!file) return;
    setError(null);
    imp.mutate({ eventId, file, dryRun, update }, {
      onSuccess: (r) => {
        setResult(r);
        setStep(dryRun ? "preview" : "done");
        if (!dryRun) toast.success(`${fmt(r.created + r.updated)} proxy forms imported, ${fmt(r.votesRecorded)} votes recorded.`);
      },
      onError: (e: any) => setError(e?.response?.data?.message ?? "Couldn't read this file. Check it's a CSV with a header row."),
    });
  }

  const willSave = result ? result.created + result.updated : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl"><FileSpreadsheet className="h-5 w-5" /> Import proxy forms</DialogTitle>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            Add many paper proxy forms at once from a spreadsheet, with their votes. Nothing is saved until you&apos;ve checked the file.
          </p>
        </DialogHeader>

        {step === "pick" && (
          <div className="flex flex-col gap-4 mt-1">
            <ol className="text-sm text-[hsl(var(--foreground))] list-decimal pl-5 space-y-1.5">
              <li>
                Download the template. It has one row per form: <span className="font-mono text-xs">chn</span>,{" "}
                <span className="font-mono text-xs">proxy</span> (the proxy&apos;s full name, or <span className="font-mono text-xs">CHAIRMAN</span>), and optional{" "}
                <span className="font-mono text-xs">holder_name</span>, <span className="font-mono text-xs">proxy_email</span>, <span className="font-mono text-xs">proxy_phone</span>,{" "}
                <span className="font-mono text-xs">form_reference</span>, <span className="font-mono text-xs">notes</span>.
              </li>
              <li>
                Votes go in <span className="font-mono text-xs">vote_1</span>, <span className="font-mono text-xs">vote_2</span>… (one per resolution):
                For, Against, Abstain, or blank. For a candidate poll there&apos;s one column per nominee:{" "}
                <span className="font-mono text-xs">vote_8_1</span>, <span className="font-mono text-xs">vote_8_2</span>…
                The template already has them. Votes count on resolutions that haven&apos;t closed.
              </li>
              <li>Save it as CSV and upload it below. Up to 5,000 rows.</li>
            </ol>

            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => downloadProxyImportTemplate(eventId)}>
                <Download className="h-3.5 w-3.5" /> Download template
              </Button>
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden"
                onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(null); e.target.value = ""; }} />
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" /> {file ? "Choose another file" : "Choose CSV file"}
              </Button>
              {file && <span className="text-sm font-medium truncate max-w-[260px]" title={file.name}>{file.name}</span>}
            </div>

            <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={update} onChange={(e) => setUpdate(e.target.checked)} />
              If a shareholder already has a form, replace its proxy and details with the file&apos;s
            </label>

            {error && <p className="text-sm rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-red-700">{error}</p>}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button disabled={!file || imp.isPending} onClick={() => run(true)}>
                {imp.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />} Check file
              </Button>
            </div>
          </div>
        )}

        {(step === "preview" || step === "done") && result && (
          <div className="flex flex-col gap-4 mt-1">
            <p className={`text-sm rounded-lg px-3 py-2 ${step === "done" ? "bg-green-50 border border-green-200 text-green-800" : "bg-amber-50 border border-amber-200 text-amber-800"}`}>
              {step === "done"
                ? <>Imported from <span className="font-semibold">{file?.name}</span>.</>
                : <>Checked <span className="font-semibold">{file?.name}</span>. Nothing has been saved yet.</>}
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <Stat label="Rows" value={result.rows} />
              <Stat label={step === "done" ? "Added" : "Will add"} value={result.created} tone="green" />
              <Stat label={step === "done" ? "Updated" : "Will update"} value={result.updated} tone="blue" />
              <Stat label={step === "done" ? "Skipped" : "Will skip"} value={result.skipped} tone={result.skipped ? "red" : undefined} />
              <Stat label={step === "done" ? "Votes recorded" : "Votes to record"} value={result.votesRecorded} />
            </div>

            <Problems rows={result.results} />

            {error && <p className="text-sm rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-red-700">{error}</p>}

            <div className="flex justify-end gap-2">
              {step === "preview" ? (
                <>
                  <Button variant="outline" onClick={() => { setStep("pick"); setResult(null); }}>Back</Button>
                  <Button disabled={willSave === 0 || imp.isPending} onClick={() => run(false)}>
                    {imp.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
                    Import {fmt(willSave)} form{willSave === 1 ? "" : "s"}
                  </Button>
                </>
              ) : (
                <Button onClick={() => onOpenChange(false)}>Done</Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "green" | "blue" | "red" }) {
  const c = tone === "green" ? "text-green-700" : tone === "blue" ? "text-blue-700" : tone === "red" ? "text-red-600" : "text-[hsl(var(--foreground))]";
  return (
    <div className="rounded-lg border border-[hsl(var(--border))] px-3 py-2">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{label}</p>
      <p className={`text-lg font-bold tabular-nums ${c}`}>{fmt(value)}</p>
    </div>
  );
}

/** Skipped rows and warnings, so staff can fix the file. */
function Problems({ rows }: { rows: ProxyImportRow[] }) {
  const items = rows.flatMap((r) => [
    ...(r.status === "SKIPPED" ? [{ row: r.row, chn: r.chn, kind: "skip" as const, code: r.code ?? "", message: r.message }] : []),
    ...(r.warnings ?? []).map((w) => ({ row: r.row, chn: r.chn, kind: "warn" as const, code: w.code, message: w.message })),
  ]);
  if (items.length === 0) {
    return <p className="text-sm text-green-700 inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" /> No problems found.</p>;
  }
  const skips = items.filter((i) => i.kind === "skip").length;
  return (
    <div className="rounded-xl border border-[hsl(var(--border))] overflow-hidden">
      <div className="px-4 py-2.5 bg-[hsl(var(--muted)/0.4)] text-sm font-semibold">
        {skips ? `${fmt(skips)} row${skips === 1 ? "" : "s"} skipped` : ""}{skips && items.length > skips ? " · " : ""}
        {items.length > skips ? `${fmt(items.length - skips)} warning${items.length - skips === 1 ? "" : "s"}` : ""}
      </div>
      <div className="max-h-[320px] overflow-y-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-[hsl(var(--muted-foreground))] border-b border-[hsl(var(--border))]">
              <th className="px-4 py-2 font-semibold w-16">Row</th>
              <th className="px-4 py-2 font-semibold w-40">CHN</th>
              <th className="px-4 py-2 font-semibold">Problem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[hsl(var(--border))]">
            {items.map((i, k) => (
              <tr key={k}>
                <td className="px-4 py-2 tabular-nums">{i.row}</td>
                <td className="px-4 py-2 font-mono text-xs">{i.chn || "—"}</td>
                <td className="px-4 py-2">
                  <span className={`inline-flex items-start gap-1.5 ${i.kind === "skip" ? "text-red-700" : "text-amber-800"}`}>
                    {i.kind === "skip" ? <XCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />}
                    <span>
                      {i.kind === "skip" ? "Skipped: " : ""}{CODE_LABEL[i.code] ?? i.message ?? i.code}
                      {i.message && CODE_LABEL[i.code] && <span className="block text-xs text-[hsl(var(--muted-foreground))]">{i.message}</span>}
                    </span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
