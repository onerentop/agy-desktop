import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[AppErrorBoundary] Uncaught render error:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[var(--bg-canvas)] p-8 text-center text-[var(--text-primary)]">
        <div className="max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 text-left shadow-lg">
          <h2 className="text-base font-semibold text-[var(--status-error)]">
            Renderer Error Recovered
          </h2>
          <p className="mt-2 text-xs text-[var(--text-secondary)]">
            An unexpected rendering error occurred. You can reset the view or reload the window.
          </p>
          <pre className="mt-3 max-h-40 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-3 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-primary)]">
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
