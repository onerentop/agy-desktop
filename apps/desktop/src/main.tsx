import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./lib/i18n.ts";
import "./styles/globals.css";
import { App } from "./App.tsx";
import { LauncherApp } from "./features/native/LauncherApp.tsx";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element not found");
}

const isLauncher = new URLSearchParams(window.location.search).get("view") === "launcher";

createRoot(rootEl).render(<StrictMode>{isLauncher ? <LauncherApp /> : <App />}</StrictMode>);
