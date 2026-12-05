import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./lib/i18n.ts";
import "./styles/globals.css";
import { App } from "./App.tsx";
import { AppErrorBoundary } from "./components/AppErrorBoundary.tsx";
import { WebPairingGate } from "./components/WebPairingGate.tsx";
import { LauncherApp } from "./features/native/LauncherApp.tsx";
import { initAgyDesktopTransport } from "./lib/transport/agyTransport.ts";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element not found");
}

const isLauncher = new URLSearchParams(window.location.search).get("view") === "launcher";

void initAgyDesktopTransport().then((transportInfo) => {
  const content = isLauncher ? (
    <LauncherApp />
  ) : transportInfo.mode === "http" ? (
    <WebPairingGate>
      <App />
    </WebPairingGate>
  ) : (
    <App />
  );

  createRoot(rootEl).render(
    <StrictMode>
      <AppErrorBoundary>{content}</AppErrorBoundary>
    </StrictMode>,
  );
});
