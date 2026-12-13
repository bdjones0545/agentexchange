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

export default defineConfig({
  build: {
    chunkSizeWarningLimit: 700,
  },
  ssr: { noExternal: true },
  plugins: [react(), tailwindcss(), localReview()],
});
