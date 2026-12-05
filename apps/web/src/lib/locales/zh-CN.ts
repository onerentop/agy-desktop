import { zhCNCore } from "./zh-CN/core.ts";
import { zhCNWorkspace } from "./zh-CN/workspace.ts";
import { zhCNSettings } from "./zh-CN/settings.ts";
import { zhCNAdvanced } from "./zh-CN/advanced.ts";

export const zhCN = {
  ...zhCNCore,
  ...zhCNWorkspace,
  ...zhCNSettings,
  ...zhCNAdvanced,
};
