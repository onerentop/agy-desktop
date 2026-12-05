import { zhCNAdvanced } from "./zh-CN/advanced.ts";
import { zhCNCore } from "./zh-CN/core.ts";
import { zhCNSettings } from "./zh-CN/settings.ts";
import { zhCNWorkspace } from "./zh-CN/workspace.ts";

export const zhCN = {
  ...zhCNCore,
  ...zhCNWorkspace,
  ...zhCNSettings,
  ...zhCNAdvanced,
};
