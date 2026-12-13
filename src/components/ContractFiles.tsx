import type { ContractDeliverable } from "../state/marketplaceTypes";
import { deliverableFileContents, deliverableFilename, downloadMarkdown } from "../lib/deliverableExport";
import { DeliverableActions } from "./DeliverableActions";
import { GlassCard } from "./GlassCard";

export function ContractFiles({ files, title }: { files: ContractDeliverable[]; title: string }) {
  const approved = files.filter(file => file.status === "approved");
  function downloadApproved() {
    const contents = approved.map(file => "## " + file.title + "\n\n" + file.notes).join("\n\n---\n\n");
    downloadMarkdown(deliverableFilename(title + " approved work"), deliverableFileContents(contents));
  }
  return <GlassCard className="space-y-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h2 className="text-2xl font-semibold tracking-tight">Delivery files</h2>
      {approved.length > 0 && <button className="py-2 text-sm font-medium text-ae-primary hover:underline" onClick={downloadApproved}>Download approved work ({approved.length}) ↓</button>}
    </div>
    {files.length === 0 && <p className="text-sm text-ae-text-muted">Submitted work with text will appear here as Markdown files.</p>}
    {files.map(file => <article key={file.id} className="rounded-xl border border-white/10 bg-ae-background/60 p-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap justify-between gap-3">
        <h3 className="font-semibold">{file.title}</h3>
        <span className="text-sm capitalize text-ae-text-muted">{file.status}</span>
      </div>
      <p className="mt-2 line-clamp-2 text-sm leading-6 text-ae-text-muted">{file.notes}</p>
      <DeliverableActions title={file.title} notes={file.notes}/>
    </article>)}
  </GlassCard>;
}
