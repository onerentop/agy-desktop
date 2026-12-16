import type {
  ComputerDisplayMetrics,
  ComputerRect,
  ComputerUiInvokeAction,
  ComputerUiNode,
  ComputerUiTreeSnapshot,
  ComputerUseCheckResult,
  ComputerWindowInfo,
} from "./domain.ts";

export interface ComputerNativeExecuteParams {
  actionKind: string;
  sessionId?: string | null;
  selfPid?: number | null;
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  button?: string;
  clicks?: number;
  modifiers?: string[];
  deltaX?: number;
  deltaY?: number;
  text?: string;
  submit?: boolean;
  key?: string;
  windowTitle?: string;
  targetProcess?: string;
  refId?: string;
  uiAction?: ComputerUiInvokeAction;
  maxDepth?: number;
  maxNodes?: number;
  query?: string;
  value?: string;
  srcRect?: ComputerRect;
  dstWidth?: number;
  dstHeight?: number;
  maxEdge?: number;
  annotate?: boolean;
  maxWaitMs?: number;
  settleMs?: number;
  minWaitMs?: number;
  pollIntervalMs?: number;
  expectTitleChange?: boolean;
}

export interface ComputerNativeExecuteResult {
  ok: boolean;
  check: ComputerUseCheckResult;
  message: string;
  displayMetrics?: ComputerDisplayMetrics;
  activeWindow?: ComputerWindowInfo | null;
  targetWindow?: ComputerWindowInfo | null;
  resolvedPoint?: { x: number; y: number };
  cornerAbortTriggered?: boolean;
  uiTree?: ComputerUiTreeSnapshot;
  uiNode?: ComputerUiNode;
  executedPattern?: string;
  blockedWindow?: string | null;
  somSkippedReason?: string | null;
  settle?: {
    settled: boolean;
    elapsedMs: number;
    samples: number;
    changed: boolean;
    titleChanged: boolean;
    finalTitle: string;
    lastDiffScore: number;
    backend: string;
  };
  nativeCapture?: {
    bgraPath: string;
    width: number;
    height: number;
    region: ComputerRect;
    elapsedMs: number;
    backend?: string;
    dirtyRects?: number;
    reusedCachedFrame?: boolean;
  };
}
