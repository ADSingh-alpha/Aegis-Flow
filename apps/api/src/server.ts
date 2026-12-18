import express from "express";
import { config } from "./config.js";
import { demoAlerts, demoOverview } from "./demo-data.js";
import { errorHandler } from "./middleware/error-handler.js";
import { validateAlertIdParam } from "./middleware/validate.js";

const app = express();
const port = config.apiPort;
const alerts = demoAlerts.map((alert) => ({ ...alert }));

app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok", mode: "demo" });
});

app.get("/api/overview", (_request, response) => {
  response.json(demoOverview);
});

app.get("/api/alerts", (_request, response) => {
  response.json(alerts);
});

app.post("/api/alerts/:id/investigate", validateAlertIdParam, (request, response) => {
  const alert = alerts.find((item) => item.id === request.params.id);
  if (!alert) {
    response.status(404).json({ error: "Alert not found" });
    return;
  }

  alert.status = "investigating";
  response.json(alert);
});

app.use((_request, response) => {
  response.status(404).json({ error: "Not found" });
});

app.use(errorHandler);

if (config.nodeEnv !== "test") {
  app.listen(port, () => {
    console.log(`Aegis Flow API listening on http://localhost:${port}`);
  });
}

export { app };
