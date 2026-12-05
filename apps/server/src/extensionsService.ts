import fs from "node:fs";
import path from "node:path";
import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import type {
  CustomSubagent,
  InstalledPlugin,
  InstructionsSnapshot,
  McpServer,
  PermissionMode,
  PluginCatalogEntry,
  PluginReview,
  SkillEntry,
} from "@agy-desktop/shared";
import {
  assertSafeMcpProbeUrl,
  McpGuardCoordinator,
  type McpTestWithToolsResult,
  type McpToolProbeItem,
  type PinnedMcpProbeTarget,
  testMcpServer as runTestMcpServer,
} from "./extensions/mcpProbeAndGuard.ts";
import {
  hasUnsafeCmdMetachars,
  normalizeAndValidateProjectSkillRelPath,
  resolveInsideDir,
  resolveWindowsExecutableFromPath,
} from "./extensions/pathSecurity.ts";
import { PluginsManager } from "./extensions/pluginsManager.ts";
import { SkillsAndInstructionsManager } from "./extensions/skillsAndInstructions.ts";
import { SubagentsManager } from "./extensions/subagentsManager.ts";
import type { RustHostClient } from "./hostClient.ts";
import type { McpRugPullGuard } from "./mcpRugPullGuard.ts";

export type { McpTestWithToolsResult, McpToolProbeItem, PinnedMcpProbeTarget };
export {
  assertSafeMcpProbeUrl,
  hasUnsafeCmdMetachars,
  normalizeAndValidateProjectSkillRelPath,
  resolveInsideDir,
  resolveWindowsExecutableFromPath,
};

export class ExtensionsService {
  private readonly mcpGuard: McpGuardCoordinator;
  private readonly skillsAndInstructions: SkillsAndInstructionsManager;
  private readonly plugins: PluginsManager;
  private readonly subagents: SubagentsManager;

  constructor(options: { userDataDir: string; host: RustHostClient }) {
    const managedPluginsDir = path.join(options.userDataDir, "plugins");
    const globalInstructionsPath = path.join(options.userDataDir, "instructions.md");
    fs.mkdirSync(managedPluginsDir, { recursive: true });

    this.mcpGuard = new McpGuardCoordinator(options.host);
    this.skillsAndInstructions = new SkillsAndInstructionsManager({
      host: options.host,
      globalInstructionsPath,
    });
    this.plugins = new PluginsManager({
      host: options.host,
      managedPluginsDir,
    });
    this.subagents = new SubagentsManager(options.host);
  }

  // --- MCP Guard & Probe ---

  setMcpRugPullGuard(guard: McpRugPullGuard | null): void {
    this.mcpGuard.setMcpRugPullGuard(guard);
  }

  clearMcpRecheckCache(serverId?: string): void {
    this.mcpGuard.clearMcpRecheckCache(serverId);
  }

  async testMcpServer(
    server: McpServer,
    options?: { allowLocalhost?: boolean },
  ): Promise<McpTestWithToolsResult> {
    return await runTestMcpServer(server, options);
  }

  async getEffectiveMcpServers(
    projectId: string | null,
    options?: { nowMs?: number },
  ): Promise<AcpMcpServerInput[]> {
    return await this.mcpGuard.getEffectiveMcpServers(
      projectId,
      {
        listPlugins: () => this.listPlugins(),
        probeServer: (srv) => this.testMcpServer(srv),
      },
      options,
    );
  }

  // --- Skills Discovery, Persistence & Editing ---

  async listSkills(projectPath?: string | null): Promise<SkillEntry[]> {
    return await this.skillsAndInstructions.listSkills(projectPath);
  }

  async toggleSkill(skillKey: string, enabled: boolean): Promise<void> {
    await this.skillsAndInstructions.toggleSkill(skillKey, enabled);
  }

  async saveSkill(input: {
    scope: "global" | "project";
    projectPath?: string | null;
    filePath: string;
    relPath?: string | null;
    content: string;
  }): Promise<void> {
    await this.skillsAndInstructions.saveSkill(input);
  }

  async createSkill(input: {
    scope: "global" | "project";
    projectPath?: string | null;
    name: string;
    description: string;
    body: string;
  }): Promise<SkillEntry> {
    return await this.skillsAndInstructions.createSkill(input);
  }

  async importSkillFromDirectory(
    sourceFolder: string,
    scope: "global" | "project",
    projectPath?: string | null,
  ): Promise<SkillEntry> {
    return await this.skillsAndInstructions.importSkillFromDirectory(
      sourceFolder,
      scope,
      projectPath,
    );
  }

  // --- Local Plugin System ---

  async listPlugins(): Promise<InstalledPlugin[]> {
    return await this.plugins.listPlugins();
  }

  async togglePlugin(pluginId: string, enabled: boolean): Promise<InstalledPlugin[]> {
    return await this.plugins.togglePlugin(pluginId, enabled);
  }

  async importPluginFolder(folderPath: string): Promise<InstalledPlugin> {
    return await this.plugins.importPluginFolder(folderPath);
  }

  async uninstallPlugin(pluginId: string): Promise<InstalledPlugin[]> {
    return await this.plugins.uninstallPlugin(pluginId);
  }

  async createSamplePlugin(): Promise<InstalledPlugin> {
    return await this.plugins.createSamplePlugin();
  }

  listCatalog(): PluginCatalogEntry[] {
    return this.plugins.listCatalog();
  }

  async installCatalogPlugin(templateId: string): Promise<InstalledPlugin> {
    return await this.plugins.installCatalogPlugin(templateId);
  }

  async importPluginArchive(archivePath: string): Promise<InstalledPlugin> {
    return await this.plugins.importPluginArchive(archivePath);
  }

  async listPluginReviews(): Promise<PluginReview[]> {
    return await this.plugins.listPluginReviews();
  }

  async upsertPluginReview(pluginId: string, rating: number, notes: string): Promise<PluginReview> {
    return await this.plugins.upsertPluginReview(pluginId, rating, notes);
  }

  // --- Global & Project Instructions ---

  getGlobalInstructionsContent(): string {
    return this.skillsAndInstructions.getGlobalInstructionsContent();
  }

  async getInstructions(
    projectId: string | null,
    preferredFile?: "AGENTS.md" | ".agy/instructions.md",
  ): Promise<InstructionsSnapshot> {
    return await this.skillsAndInstructions.getInstructions(projectId, preferredFile);
  }

  async saveInstructions(input: {
    scope: "global" | "project";
    projectId?: string | null;
    projectFile?: "AGENTS.md" | ".agy/instructions.md";
    content: string;
  }): Promise<InstructionsSnapshot> {
    return await this.skillsAndInstructions.saveInstructions(input);
  }

  // --- Subagents ---

  getGlobalSubagentDirs(): string[] {
    return this.subagents.getGlobalSubagentDirs();
  }

  async listSubagents(projectPath?: string | null): Promise<CustomSubagent[]> {
    return await this.subagents.listSubagents(projectPath);
  }

  async createSubagent(input: {
    slug: string;
    name: string;
    description?: string;
    systemPrompt?: string;
    model?: string | null;
    permissionMode?: PermissionMode | null;
    tools?: string[];
    enabled?: boolean;
  }): Promise<CustomSubagent> {
    return await this.subagents.createSubagent(input);
  }

  async updateSubagent(input: {
    id: string;
    slug?: string;
    name?: string;
    description?: string;
    systemPrompt?: string;
    model?: string | null;
    permissionMode?: PermissionMode | null;
    tools?: string[];
    enabled?: boolean;
  }): Promise<CustomSubagent> {
    return await this.subagents.updateSubagent(input);
  }

  async toggleSubagent(
    id: string,
    enabled: boolean,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    return await this.subagents.toggleSubagent(id, enabled, projectPath);
  }

  async setSubagentModel(
    id: string,
    model: string | null,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    return await this.subagents.setSubagentModel(id, model, projectPath);
  }

  async setSubagentThoughtLevel(
    id: string,
    thoughtLevel: string | null,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    return await this.subagents.setSubagentThoughtLevel(id, thoughtLevel, projectPath);
  }

  async deleteSubagent(id: string): Promise<void> {
    await this.subagents.deleteSubagent(id);
  }
}
