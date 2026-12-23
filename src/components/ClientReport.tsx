import type { CSSProperties, Ref } from "react";
import { reportDate, type Brand, type ReportItem } from "../lib/clientReports";
import { Markdown } from "./Markdown";
import paperStyles from "./clientReport.css?raw";

type ReportProps = {
  brand: Brand;
  client: string;
  title: string;
  intro: string;
  items: Omit<ReportItem, "contractId">[];
  date: string;
  paperRef?: Ref<HTMLElement>;
};

// Only the paper is exported. The editor, account details and contract links are siblings.
export function ClientReport({ brand, client, title, intro, items, date, paperRef }: ReportProps) {
  return (
    <>
      <style>{paperStyles}</style>
      <article className="client-paper" ref={paperRef} style={{ "--brand": brand.color } as CSSProperties}>
        <header className="masthead">
          <div className="agency">
            {brand.logo && <img src={brand.logo} alt="" />}
            {brand.name.trim() && <span>{brand.name.trim()}</span>}
          </div>
          <time>{date}</time>
        </header>
        <p className="kicker">Prepared for {client}</p>
        <h2 className="headline">{title.trim() || "Client report"}</h2>
        {intro.trim() && <p className="intro">{intro.trim()}</p>}
        {items.map((item, index) => (
          <section key={item.key}>
            <div className="byline">
              <span className="num">{String(index + 1).padStart(2, "0")}</span>
              <time>{reportDate(item.date)}</time>
            </div>
            {item.title.trim() !== title.trim() && <div className="section-title"><h3>{item.title}</h3></div>}
            <Markdown className="prose" source={item.text}/>
          </section>
        ))}
      </article>
    </>
  );
}

/** Serialize the React-rendered paper, never raw seller markdown. No scripts or remote assets. */
export function reportDocument(paper: HTMLElement) {
  const doc = document.implementation.createHTMLDocument(paper.querySelector("h2")?.textContent || "Client report");
  doc.documentElement.lang = "en";
  const policy = doc.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  const css = doc.createElement("style");
  css.textContent = "body{margin:0;background:#edf2f0}@media print{body{background:white}}" + paperStyles;
  doc.head.prepend(charset, policy, viewport);
  doc.head.append(css);
  doc.body.append(doc.importNode(paper, true));
  return "<!doctype html>" + doc.documentElement.outerHTML;
}
