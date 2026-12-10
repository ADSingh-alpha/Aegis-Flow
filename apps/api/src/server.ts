import express from "express";
import { demoAlerts, demoOverview } from "./demo-data.js";

const app = express();
const port = Number(process.env.API_PORT ?? 4000);

app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok", mode: "demo" });
});

app.get("/api/overview", (_request, response) => {
  response.json(demoOverview);
});

app.get("/api/alerts", (_request, response) => {
  response.json(demoAlerts);
});

app.use((_request, response) => {
  response.status(404).json({ error: "Not found" });
});

app.listen(port, () => {
  console.log(`Aegis Flow API listening on http://localhost:${port}`);
});
