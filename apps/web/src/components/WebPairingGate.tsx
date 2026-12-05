import {
  AlertCircle,
  ArrowRight,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getActiveTransportInfo,
  initAgyDesktopTransport,
  onTransportAuthRequired,
  switchToLocalElectron,
} from "../lib/transport/agyTransport.ts";
import {
  isSameOriginBaseUrl,
  normalizeServerBaseUrl,
  pairWithRemoteServer,
} from "../lib/transport/connectionTarget.ts";

interface WebPairingGateProps {
  children: ReactNode;
}

type GateState = "probing" | "authenticated" | "unauthenticated";

export function WebPairingGate({ children }: WebPairingGateProps) {
  const { t } = useTranslation();
  const initialInfo = getActiveTransportInfo();
  const defaultOrigin =
    typeof window !== "undefined" && window.location?.origin ? window.location.origin : "";
  const initialServerUrl = initialInfo.baseUrl || defaultOrigin;

  const [gateState, setGateState] = useState<GateState>("probing");
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [pairingCode, setPairingCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const probeStatus = useCallback(async () => {
    const info = getActiveTransportInfo();
    const probeBase = info.baseUrl;
    const sameOrigin = isSameOriginBaseUrl(probeBase);
    const token = info.target.mode === "remote" ? info.target.token : "";

    setGateState("probing");
    setErrorMessage(null);
    try {
      const remoteProxy =
        typeof window !== "undefined" ? window.__AGY_ELECTRON_BRIDGE__?.remoteProxy : undefined;
      if (info.isElectron && remoteProxy) {
        const status = await remoteProxy.checkStatus();
        if (status.ok) {
          setGateState("authenticated");
          return;
        }
        setGateState("unauthenticated");
        return;
      }

      const headers: Record<string, string> = {
        "X-AGY-Requested-With": "1",
        "X-AGY-Remote": "1",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`${probeBase}/api/status`, {
        method: "GET",
        headers,
        credentials: sameOrigin ? "include" : "omit",
      });
      const contentType = res.headers.get("content-type") ?? "";
      if (res.ok && contentType.toLowerCase().includes("application/json")) {
        const body: unknown = await res.json().catch(() => null);
        if (typeof body === "object" && body !== null) {
          setGateState("authenticated");
          return;
        }
      }
      setGateState("unauthenticated");
    } catch {
      setGateState("unauthenticated");
    }
  }, []);

  useEffect(() => {
    void probeStatus();
  }, [probeStatus]);

  useEffect(() => {
    return onTransportAuthRequired(() => {
      setErrorMessage(t("cpAuthExpired"));
      setGateState("unauthenticated");
    });
  }, [t]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const trimmedCode = pairingCode.trim();
    if (!trimmedCode) {
      setErrorMessage(t("cpCodeRequired"));
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const normalized = normalizeServerBaseUrl(serverUrl);
      const effectiveBaseUrl =
        !initialInfo.isElectron && isSameOriginBaseUrl(normalized) ? "" : normalized;
      const deviceName = initialInfo.isElectron ? "AGY Desktop" : "AGY Web Client";
      await pairWithRemoteServer(effectiveBaseUrl, trimmedCode, deviceName);
      await initAgyDesktopTransport();
      setPairingCode("");
      setGateState("authenticated");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (gateState === "authenticated") {
    return <>{children}</>;
  }

  if (gateState === "probing") {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-[var(--bg-canvas)] px-4 text-[var(--text-primary)]">
        <div className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5 text-sm text-[var(--text-secondary)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--text-primary)]" />
          <span>{t("cpProbingServer")}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[var(--bg-canvas)] px-4 py-8 text-[var(--text-primary)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-primary)]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              {t("cpGateTitle")}
            </h1>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{t("cpGateSubtitle")}</p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 flex flex-col gap-3.5">
          <label className="flex flex-col gap-1.5 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <Globe className="h-3.5 w-3.5" />
              <span>{t("cpServerUrlLabel")}</span>
            </span>
            <input
              type="url"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="http://192.168.1.50:3890"
              autoComplete="url"
              required
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <KeyRound className="h-3.5 w-3.5" />
              <span>{t("cpPairingCodeLabel")}</span>
            </span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={pairingCode}
              onChange={(e) => setPairingCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  e.preventDefault();
                }
              }}
              placeholder={t("cpPairingCodePlaceholder")}
              required
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-sm tracking-widest text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
            />
          </label>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-xs text-[var(--status-error)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="break-words">{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !serverUrl.trim() || !pairingCode.trim()}
            className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-4 py-2 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ArrowRight className="h-3.5 w-3.5" />
            )}
            <span>{submitting ? t("cpConnecting") : t("cpConnectBtn")}</span>
          </button>
        </form>

        {initialInfo.isElectron && (
          <div className="mt-4 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={() => switchToLocalElectron()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--ds-tile-hover)]"
            >
              <Laptop className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("cpSwitchToLocalBtn")}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
