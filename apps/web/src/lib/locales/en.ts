import { enCore } from "./en/core.ts";
import { enWorkspace } from "./en/workspace.ts";
import { enSettings } from "./en/settings.ts";
import { enAdvanced } from "./en/advanced.ts";

export const en = {
  ...enCore,
  ...enWorkspace,
  ...enSettings,
  ...enAdvanced,
};
