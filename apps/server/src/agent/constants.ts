export const API_KEY_SECRET_NAME = "gemini-api-key";
export const RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
export const OFFICIAL_QUOTA_SWR_MS = 60 * 1000;
export const OFFICIAL_QUOTA_FORCE_MIN_MS = 3 * 1000;
export const PREATTACH_DEBOUNCE_MS = 180;
export const MAX_IDLE_PREATTACHED_SESSIONS = 4;
export const LLM_COMPACTION_TIMEOUT_MS = 45_000;
export const LLM_AUTO_TITLE_TIMEOUT_MS = 12_000;
export const PRE_TURN_SNAPSHOT_WAIT_MS = 1_500;
export const CANCEL_FORCE_SETTLE_MS = 3_000;
export const BACKEND_PROBE_CACHE_TTL_MS = 30_000;
export const MACOS_OPEN_USAGE_APPLESCRIPT = [
  "on run argv",
  "  set binPath to item 1 of argv",
  '  tell application "Terminal"',
  "    activate",
  "    do script (quoted form of binPath)",
  "  end tell",
  "end run",
].join("\n");

/**
 * Builds a strictly parameterized spawn specification for launching the official CLI
 * in an interactive terminal without shell/AppleScript string interpolation or shared temp `.cmd` files.
 */
export const HOT_CACHE_TTL_MS = 5_000;
export const ORCHESTRATOR_REVIEW_CADENCE_CALLS = 60;
export const MAX_ORCHESTRATOR_HANDOFFS = 7;
export const MAX_TURN_AUTO_RECOVERIES = 2;
export const BACKEND_SECRET_MASK = "••••••••";
export const SENSITIVE_BACKEND_ENV_KEY_RE = /(key|token|secret|password|auth|credential)/i;
