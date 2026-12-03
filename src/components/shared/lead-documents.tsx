"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Image as ImageIcon, Loader2, Trash2, Upload } from "lucide-react";
import { createOperationDocument, deleteOperationDocument, listLeadDocuments, type LeadDocumentItem } from "@/app/actions/operation-documents";
import { unwrap } from "@/lib/action-result";
import type { OperationDocumentType } from "@prisma/client";

const TYPES = [
  ["CEDULA", "Cédula"], ["PASAPORTE", "Pasaporte"], ["CONTRATO", "Contrato"], ["COMPROBANTE_PAGO", "Comprobante de pago"],
  ["TITULO_PROPIEDAD", "Título de propiedad"], ["CERTIFICACION_TITULO", "Certificación de título"], ["DDC_SOPORTE", "Soporte de debida diligencia"], ["OTRO", "Otro"],
] as const;
const TYPE_LABEL: Record<string, string> = Object.fromEntries(TYPES);

/** Documentos del cliente: lista, subir (PDF/JPG/PNG/WEBP hasta 15 MB) y eliminar. Se usa en Negocios y en Conversaciones. */
export function LeadDocuments({ workspaceId, leadId, compact }: { workspaceId: string; leadId: string; compact?: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState<LeadDocumentItem[] | null>(null);
  const [type, setType] = useState<string>("CEDULA");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);

  const load = useCallback(() => { listLeadDocuments(leadId).then(setDocs).catch(() => { setDocs([]); setError("No se pudieron cargar los documentos."); }); }, [leadId]);
  useEffect(() => { setDocs(null); load(); }, [load]);

  async function upload(files: FileList | File[]) {
    setError(""); setBusy(true);
    try {
      for (const f of Array.from(files)) {
        const fd = new FormData(); fd.append("file", f, f.name);
        unwrap(await createOperationDocument(fd, { workspaceId, leadId, type: type as OperationDocumentType, name: f.name.replace(/\.[^.]+$/, "") }));
      }
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir el documento.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(d: LeadDocumentItem) {
    if (!window.confirm(`¿Eliminar "${d.name}"?`)) return;
    setError("");
    try {
      await deleteOperationDocument(d.id);
      setDocs((cur) => (cur ?? []).filter((x) => x.id !== d.id));
    } catch {
      setError("No se pudo eliminar el documento.");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div onDragEnter={(e) => { e.preventDefault(); setDragging(true); }} onDragOver={(e) => e.preventDefault()} onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}
        className={`rounded-xl border-2 border-dashed ${compact ? "p-3" : "p-5"} flex flex-col items-center gap-2 transition-colors ${dragging ? "border-primary bg-primary/5" : "border-gray-200 bg-gray-50"}`}>
        <div className="flex w-full items-center gap-2">
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Tipo de documento"
            className="h-8 flex-1 rounded-md border border-gray-200 bg-white px-2 text-xs outline-none">
            {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary/90 disabled:opacity-60">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} Subir
          </button>
        </div>
        {!compact && <p className="text-[11px] text-gray-400">o arrastra archivos aquí · PDF, JPG, PNG — hasta 15 MB</p>}
        <input ref={fileRef} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" className="hidden"
          onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ""; }} />
      </div>
      {error && <p className="text-[11px] text-red-600">{error}</p>}
      <ul className="space-y-1">
        {docs === null && <li className="text-[11px] text-muted-foreground">Cargando…</li>}
        {docs?.length === 0 && <li className="text-center text-[11px] text-muted-foreground">Sin documentos todavía.</li>}
        {docs?.map((d) => (
          <li key={d.id} className="group flex items-center gap-2 rounded-lg border border-gray-100 bg-white px-2.5 py-2">
            {d.mimeType?.startsWith("image/") ? <ImageIcon className="h-4 w-4 shrink-0 text-blue-500" /> : <FileText className="h-4 w-4 shrink-0 text-amber-600" />}
            <a href={d.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-medium text-gray-800 hover:underline">{d.name}</span>
              <span className="block text-[10px] text-gray-400">{TYPE_LABEL[d.type] ?? d.type} · {new Date(d.createdAt).toLocaleDateString("es-DO")}</span>
            </a>
            <button type="button" aria-label={`Eliminar ${d.name}`} onClick={() => void remove(d)} className="text-gray-300 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
