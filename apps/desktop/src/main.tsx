import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./lib/i18n.ts";
import "./styles/globals.css";
import { App } from "./App.tsx";
import { AppErrorBoundary } from "./components/AppErrorBoundary.tsx";
import { LauncherApp } from "./features/native/LauncherApp.tsx";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element not found");
}

const isLauncher = new URLSearchParams(window.location.search).get("view") === "launcher";

createRoot(rootEl).render(
  <StrictMode>
    <AppErrorBoundary>{isLauncher ? <LauncherApp /> : <App />}</AppErrorBoundary>
  </StrictMode>,
);
