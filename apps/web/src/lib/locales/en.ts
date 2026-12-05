import { enAdvanced } from "./en/advanced.ts";
import { enCore } from "./en/core.ts";
import { enSettings } from "./en/settings.ts";
import { enWorkspace } from "./en/workspace.ts";

export const en = {
  ...enCore,
  ...enWorkspace,
  ...enSettings,
  ...enAdvanced,
};
