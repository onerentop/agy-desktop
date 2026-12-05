import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { MobileErrorBoundary } from "./components/MobileErrorBoundary.tsx";
import "./styles/app.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <MobileErrorBoundary>
        <App />
      </MobileErrorBoundary>
    </StrictMode>,
  );
}
