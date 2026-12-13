import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ClientReport, reportDocument } from "./components/ClientReport";
import { reportDate } from "./lib/clientReports";
import { deliverableFilename, downloadTextFile } from "./lib/deliverableExport";
import { portalTime, PortalError, type Reply } from "./lib/portal";
import { portalRequest, usePortal } from "./lib/usePortal";
import "./review.css";

function Review({ guest }: { guest: string }) {
  const { portal, setPortal, unavailable, offline, refresh } = usePortal(guest);
  const [editing, setEditing] = useState<{ version: number; decision: Reply["decision"] } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const paper = useRef<HTMLElement>(null);

  if (!guest || unavailable) return (
    <main className="empty"><h1>This link is unavailable</h1>
      <p>Ask the person who shared the report for a new link.</p></main>
  );
  if (!portal || offline) return <main className="empty" role="status">{offline ?
    <><p>Can’t reach this report.</p><button onClick={() => void refresh()}>Try again</button></> : "Opening report…"}</main>;
  const { report, reply, version, expires } = portal;
  const current = editing?.version === version ? editing.decision : null;
  const start = (decision: Reply["decision"]) => {
    setNote("");
    setError("");
    setEditing({ version, decision });
  };
  async function send() {
    if (!current || busy || (current === "changes" && !note.trim())) return;
    setBusy(true);
    setError("");
    try {
      const updated = await portalRequest({ action: "reply", guest, version, decision: current, note });
      setPortal(previous => previous && previous.version > updated.version ? previous : updated);
      setEditing(null);
      setNote("");
    } catch (e) {
      setError(e instanceof PortalError ? e.message : "Unable to send your response. Try again.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  function download() {
    if (paper.current) downloadTextFile(deliverableFilename(report.title).replace(/\.md$/, ".html"),
      reportDocument(paper.current), "text/html");
  }

  return (
    <main className="review">
      <div className="topline">
        <span>Private review <b>·</b> Version {version}</span>
        <div className="tools">
          <button className="jump" onClick={() => document.getElementById("response")?.scrollIntoView()}>Review ↓</button>
          <button onClick={download}>Download report ↓</button>
        </div>
      </div>
      <div className="review-grid">
        <ClientReport brand={report.brand} title={report.title} client={report.client} intro={report.intro}
          items={report.items.map((item, index) => ({ ...item, key: String(index) }))}
          date={reportDate(new Date(portal.published).toISOString())} paperRef={paper}/>
        <aside id="response" aria-label="Your review">
          <div className="panel" aria-live="polite">
            {reply ? <>
              <span className="caption">Response recorded</span>
              <h1>{reply.decision === "approved" ? "Report approved" : "Changes requested"}</h1>
              <p>{portalTime(reply.at)} · Version {version}</p>
              {reply.note && <blockquote>{reply.note}</blockquote>}
              {reply.decision === "changes" && <p>Use this link to check for a revised report.</p>}
            </> : current ? <>
              <h1>{current === "changes" ? "Request changes" : "Approve report"}</h1>
              <label>{current === "changes" ? "What should change?" : "Note (optional)"}
                <textarea autoFocus rows={5} value={note} maxLength={2000} disabled={busy}
                  onChange={event => setNote(event.target.value)}/>
              </label>
              <p>Your response applies to version {version} only. It won’t authorize a payment.</p>
              <button className="primary" disabled={busy || (current === "changes" && !note.trim())}
                onClick={() => void send()}>{busy ? "Sending…" : current === "changes" ? "Send request" : "Confirm approval"}</button>
              <button disabled={busy} onClick={() => { setEditing(null); setError(""); }}>Cancel</button>
            </> : <>
              <span className="caption">Awaiting review</span>
              <h1>Ready to approve?</h1>
              <p>{editing ? "The report has changed. Review this version before responding." :
                "Check the report and let " + (report.brand.name || "the team") + " know if you need changes."}</p>
              <button className="primary" onClick={() => start("approved")}>Approve report</button>
              <button onClick={() => start("changes")}>Request changes</button>
            </>}
            {error && !reply && <p role="alert">{error}</p>}
          </div>
          <p className="expiry">Link expires {portalTime(expires)}</p>
        </aside>
      </div>
    </main>
  );
}

// The guest credential stays in the fragment. Never initialize the marketplace or its session.
const root = createRoot(document.getElementById("review-root")!);
function render() {
  const hash = location.hash.slice(1);
  const guest = /^[a-f0-9]{64}$/.test(hash) ? hash : "";
  root.render(<Review guest={guest} key={guest}/>);
}
window.addEventListener("hashchange", render);
render();
