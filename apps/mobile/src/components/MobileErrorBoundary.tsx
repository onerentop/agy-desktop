import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

export interface MobileErrorBoundaryProps {
  children: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
}

export interface MobileErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class MobileErrorBoundary extends Component<
  MobileErrorBoundaryProps,
  MobileErrorBoundaryState
> {
  constructor(props: MobileErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
    };
  }

  static getDerivedStateFromError(error: Error): MobileErrorBoundaryState {
    return {
      hasError: true,
      error,
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  private readonly handleRetry = (): void => {
    this.setState({
      hasError: false,
      error: null,
    });
  };

  private readonly handleReload = (): void => {
    if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
      window.location.reload();
    }
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message = this.state.error?.message?.trim() || "页面渲染时发生未知异常";

    return (
      <div className="safe-px safe-pb flex h-[100dvh] w-full items-center justify-center overflow-auto bg-[var(--bg-canvas)] px-5 py-6 text-[var(--text-primary)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error)]">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-[var(--text-primary)]">
                页面遇到渲染异常
              </h1>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                已拦截错误以防止白屏，你可以重试渲染或刷新页面。
              </p>
            </div>
          </div>

          <div
            role="alert"
            aria-live="assertive"
            className="mb-5 rounded-xl border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3.5 py-2.5 font-mono text-xs break-words text-[var(--status-error-fg)]"
          >
            {message}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent-cta-bg)] px-4 py-2.5 text-sm font-medium text-[var(--accent-cta-fg)] transition-transform enabled:active:scale-[0.96]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>重试渲染</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-transform enabled:active:scale-[0.96]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>刷新页面</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
