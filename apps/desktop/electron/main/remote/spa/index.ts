import { REMOTE_APP_ICON_SVG, REMOTE_PWA_MANIFEST } from "./assets.ts";
import { buildRemoteSpaHtml } from "./markup.ts";
import { REMOTE_SPA_SCRIPT_ACTIONS } from "./scriptActions.ts";
import { REMOTE_SPA_SCRIPT_NETWORK } from "./scriptNetwork.ts";
import { REMOTE_SPA_SCRIPT_ORCHESTRATION } from "./scriptOrchestration.ts";
import { REMOTE_SPA_SCRIPT_RENDER } from "./scriptRender.ts";
import { REMOTE_SPA_SCRIPT_STATE } from "./scriptState.ts";
import { REMOTE_SPA_SCRIPT_VISUALS } from "./scriptVisuals.ts";
import { REMOTE_SPA_SCRIPT_WORKSPACE } from "./scriptWorkspace.ts";
import { REMOTE_SPA_STYLES } from "./styles.ts";

export { REMOTE_APP_ICON_SVG, REMOTE_PWA_MANIFEST };

const REMOTE_SPA_SCRIPT = [
  REMOTE_SPA_SCRIPT_STATE,
  REMOTE_SPA_SCRIPT_VISUALS,
  REMOTE_SPA_SCRIPT_NETWORK,
  REMOTE_SPA_SCRIPT_WORKSPACE,
  REMOTE_SPA_SCRIPT_ORCHESTRATION,
  REMOTE_SPA_SCRIPT_RENDER,
  REMOTE_SPA_SCRIPT_ACTIONS,
].join("\n");

export const REMOTE_SPA_HTML = buildRemoteSpaHtml(REMOTE_SPA_STYLES, REMOTE_SPA_SCRIPT);
