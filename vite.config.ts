import { tmpdir } from "node:os";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { portalHandler, portalStore } from "./server/localPortal";

// Local review links are intentionally unavailable on hosted builds and LAN previews.
function localReview(): Plugin {
  return {
    name: "local-client-review",
    apply: "serve",
    configureServer(server) {
      if (!["localhost", "127.0.0.1"].includes(String(server.config.server.host ?? "localhost"))) return;
      const dir = join(tmpdir(), "agentexchange-local-reviews-" + (process.getuid?.() ?? "local"));
      const store = portalStore(dir);
      store.cleanup();
      const timer = setInterval(() => store.cleanup(), 3600000);
      timer.unref();
      server.httpServer?.once("close", () => clearInterval(timer));
      server.middlewares.use("/__client-review", portalHandler(store));
      server.middlewares.use("/review.html", (_req, res, next) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Frame-Options", "DENY");
        res.setHeader("Referrer-Policy", "no-referrer");
        next();
      });
    },
  };
}

export default defineConfig(({ command, mode, isSsrBuild }) => {
  const demo = command === "serve" && mode === "agency-demo";
  return {
    build: {
      chunkSizeWarningLimit: 700,
      ...(!isSsrBuild ? { rolldownOptions: { input: { app: "index.html", review: "review.html" } } } : {}),
    },
    ssr: { noExternal: true },
    server: demo ? { port: 5195 } : undefined,
    define: demo ? {
      "import.meta.env.VITE_SUPABASE_URL": '""',
      "import.meta.env.VITE_SUPABASE_ANON_KEY": '""',
    } : undefined,
    plugins: [react(), tailwindcss(), localReview(), demo && {
      name: "agency-demo-banner",
      transformIndexHtml(html: string) {
        return html.replace("<body>", `<body><div style="padding:6px;text-align:center;background:#12382e;color:#b2f8cf;font:13px system-ui">Local demo · Example orders only · <a href="/contracts/agency" style="text-decoration:underline">Agency plan</a> · <a href="/contracts/example" style="text-decoration:underline">Completed order</a></div>`);
      },
    }],
  };
});
