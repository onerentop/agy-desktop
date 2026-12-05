export interface PreviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreviewConsoleEntry {
  id: string;
  level: "error" | "warn" | "info";
  message: string;
  sourceId?: string;
  line?: number;
  timestamp: number;
}

export interface PreviewPickedElement {
  tabId: string;
  url: string;
  title: string;
  selector: string;
  tag: string;
  id?: string;
  classes: string[];
  text: string;
  rect: { x: number; y: number; width: number; height: number };
  styles: Record<string, string>;
  outerHtmlSnippet: string;
}

export interface PreviewChoiceSelection {
  tabId: string;
  url: string;
  title: string;
  choiceId: string;
  label: string;
  prompt?: string;
  autoSend?: boolean;
}

export interface OpenPreviewHtmlInput {
  html?: string;
  filePath?: string;
  title?: string;
  newTab?: boolean;
  tabId?: string;
  workspacePath?: string | null;
}

export type PreviewViewportPreset =
  | "desktop"
  | "mobile"
  | "mobile-landscape"
  | "tablet"
  | "tablet-landscape";

export interface PreviewTabState {
  tabId: string;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  isLocalHtml: boolean;
  localFilePath: string | null;
  consoleErrorCount?: number;
  pickerActive?: boolean;
  viewportPreset?: PreviewViewportPreset;
}

export interface PreviewTabsState {
  activeTabId: string | null;
  tabs: PreviewTabState[];
}

export type PreviewState = PreviewTabsState;

export interface AgyDesktopPreviewApi {
  genUi: {
    openExternal: (html: string, title?: string) => Promise<void>;
  };
  preview: {
    getState: () => Promise<PreviewTabsState>;
    mount: (bounds: PreviewBounds, initialUrl?: string) => Promise<PreviewTabsState>;
    unmount: () => Promise<void>;
    setBounds: (bounds: PreviewBounds) => Promise<void>;
    createTab: (initialUrl?: string) => Promise<PreviewTabsState>;
    activateTab: (tabId: string) => Promise<PreviewTabsState>;
    closeTab: (tabId: string) => Promise<PreviewTabsState>;
    navigate: (url: string, tabId?: string) => Promise<PreviewTabsState>;
    openLocalHtml: (
      workspacePath: string,
      relPath: string,
      tabId?: string,
    ) => Promise<PreviewTabsState>;
    openPreviewHtml: (input: OpenPreviewHtmlInput) => Promise<PreviewTabsState>;
    goBack: (tabId?: string) => Promise<void>;
    goForward: (tabId?: string) => Promise<void>;
    reload: (tabId?: string) => Promise<void>;
    openExternal: (url: string) => Promise<void>;
    setElementPicker: (enabled: boolean, tabId?: string) => Promise<{ active: boolean }>;
    setViewportPreset: (preset: PreviewViewportPreset, tabId?: string) => Promise<PreviewTabsState>;
    getConsoleEntries: (tabId?: string) => Promise<PreviewConsoleEntry[]>;
    clearConsoleEntries: (tabId?: string) => Promise<void>;
    onStateChange: (listener: (state: PreviewTabsState) => void) => () => void;
    onElementPicked: (listener: (element: PreviewPickedElement) => void) => () => void;
    onChoiceSelected: (listener: (choice: PreviewChoiceSelection) => void) => () => void;
    onConsoleEntry: (listener: (tabId: string, entry: PreviewConsoleEntry) => void) => () => void;
  };
  visuals: {
    read: (
      visualId: string,
    ) => Promise<
      | { ok: true; visualId: string; html: string; title?: string; height?: number }
      | { ok: false; error: string; status: number }
    >;
  };
}
