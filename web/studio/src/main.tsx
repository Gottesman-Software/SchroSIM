import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { setWorkerFactory } from "./engine/jobs";

// Long computations (Monte Carlo, sweeps, large pattern tables) run in a worker so the page stays responsive.
setWorkerFactory(() => new Worker(new URL("./engine/worker.ts", import.meta.url), { type: "module" }));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
