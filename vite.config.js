import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

const apiHandlers = {
  "/api/garmin/activities": () => import("./api/garmin/activities.js"),
  "/api/garmin/track": () => import("./api/garmin/track.js"),
};

function localApiPlugin() {
  return {
    name: "local-garmin-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url || "/", "http://localhost");
        const loadHandler = apiHandlers[url.pathname];
        if (!loadHandler) {
          next();
          return;
        }

        try {
          const { default: handler } = await loadHandler();
          const apiResponse = {
            setHeader(name, value) {
              response.setHeader(name, value);
              return this;
            },
            status(statusCode) {
              response.statusCode = statusCode;
              return this;
            },
            json(payload) {
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.end(JSON.stringify(payload));
              return this;
            },
          };

          await handler({
            method: request.method,
            query: Object.fromEntries(url.searchParams),
          }, apiResponse);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "GARMIN_PERSONAL_API_KEY");
  if (!process.env.GARMIN_PERSONAL_API_KEY && env.GARMIN_PERSONAL_API_KEY) {
    process.env.GARMIN_PERSONAL_API_KEY = env.GARMIN_PERSONAL_API_KEY;
  }

  return {
    plugins: [react(), localApiPlugin()],
  };
});
