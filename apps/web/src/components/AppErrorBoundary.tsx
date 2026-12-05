import { Component, type ErrorInfo, type ReactNode } from "react";

export interface AppErrorBoundaryProps {
  children: ReactNode;
  variant?: "full" | "panel";
  label?: string;
  resetKey?: string | number | null;
  className?: string;
}

interface State {
  error: Error | null;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const scope = this.props.label ? `:${this.props.label}` : "";
    console.error(`[AppErrorBoundary${scope}] Uncaught render error:`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const isPanel = this.props.variant === "panel";
    const heading = this.props.label
      ? `${this.props.label} Error Recovered`
      : "Renderer Error Recovered";

    if (isPanel) {
      return (
        <div
          className={`flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center bg-[var(--bg-canvas)] p-4 text-center text-[var(--text-primary)] ${this.props.className ?? ""}`}
        >
          <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 text-left shadow-sm">
            <h3 className="text-sm font-semibold text-[var(--status-error)]">{heading}</h3>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
              This panel encountered a rendering error. Other workspace areas remain unaffected.
            </p>
            <pre className="selectable-content mt-2.5 max-h-32 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-2.5 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-primary)]">
              {this.state.error.message}
            </pre>
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
              >
                Reload Window
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[var(--bg-canvas)] p-8 text-center text-[var(--text-primary)]">
        <div className="max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 text-left shadow-lg">
          <h2 className="text-base font-semibold text-[var(--status-error)]">{heading}</h2>
          <p className="mt-2 text-xs text-[var(--text-secondary)]">
            An unexpected rendering error occurred. You can reset the view or reload the window.
          </p>
          <pre className="selectable-content mt-3 max-h-40 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-3 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-primary)]">
            {this.state.error.message}
          </pre>
          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              Reload Window
            </button>
          </div>
        </div>
      </div>
    );
  }
}
