import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { InstructionsSnapshot, SkillEntry } from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import {
  assertValidProjectInstructionFile,
  isContainedWithTrailingSep,
  normalizeAndValidateProjectSkillRelPath,
  parseSkillFrontmatter,
  resolveInsideDir,
  slugifyName,
  UNC_PATH_RE,
} from "./pathSecurity.ts";

export class SkillsAndInstructionsManager {
  private readonly host: RustHostClient;
  private readonly globalInstructionsPath: string;

  constructor(options: { host: RustHostClient; globalInstructionsPath: string }) {
    this.host = options.host;
    this.globalInstructionsPath = options.globalInstructionsPath;
  }

  // --- Skills Discovery, Persistence & Editing ---

  private getGlobalSkillDirs(): string[] {
    const home = os.homedir();
    return [path.join(home, ".gemini", "config", "skills"), path.join(home, ".agents", "skills")];
  }

  async listSkills(projectPath?: string | null): Promise<SkillEntry[]> {
    const states = await this.host.call("skills.listStates", {});
    const stateMap = new Map<string, boolean>();
    for (const s of states) stateMap.set(s.skillKey, s.enabled);

    const results: SkillEntry[] = [];
    const seenPaths = new Set<string>();

    const scanRoot = (dir: string, scope: "global" | "project", relPrefix: string | null) => {
      if (!fs.existsSync(dir)) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const skillFile = path.join(dir, entry.name, "SKILL.md");
        if (!fs.existsSync(skillFile)) continue;
        const normKey = path.resolve(skillFile);
        const dedupeKey = process.platform === "win32" ? normKey.toLowerCase() : normKey;
        if (seenPaths.has(dedupeKey)) continue;
        seenPaths.add(dedupeKey);

        try {
          const content = fs.readFileSync(skillFile, "utf8");
          const { name, description } = parseSkillFrontmatter(content, entry.name);
          const key = `${scope}:${normKey}`;
          results.push({
            key,
            name,
            description,
            scope,
            sourceDir: dir,
            filePath: normKey,
            relPath: relPrefix ? `${relPrefix}/${entry.name}/SKILL.md` : null,
            content,
            enabled: stateMap.get(key) ?? true,
          });
        } catch {
          // ignore unreadable skill file
        }
      }
    };

    if (projectPath) {
      for (const relPrefix of [".gemini/skills", ".agents/skills", ".agent/skills"]) {
        scanRoot(path.join(projectPath, relPrefix), "project", relPrefix);
      }
    }

    for (const globalDir of this.getGlobalSkillDirs()) {
      scanRoot(globalDir, "global", null);
    }

    results.sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === "project" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return results;
  }

  async toggleSkill(skillKey: string, enabled: boolean): Promise<void> {
    await this.host.call("skills.setState", { skillKey, enabled });
  }

  async saveSkill(input: {
    scope: "global" | "project";
    projectPath?: string | null;
    filePath: string;
    relPath?: string | null;
    content: string;
  }): Promise<void> {
    if (input.scope === "project") {
      if (!input.projectPath || !input.relPath) {
        throw new Error("Project path and relative path are required to save a project skill");
      }
      const safeRelPath = normalizeAndValidateProjectSkillRelPath(input.relPath);
      await this.host.call("files.writeText", {
        projectPath: input.projectPath,
        relPath: safeRelPath,
        content: input.content,
      });
      return;
    }

    if (!input.filePath || input.filePath.includes("\0") || UNC_PATH_RE.test(input.filePath)) {
      throw new Error("Refused to write global skill to invalid or UNC path");
    }
    const allowedDirs = this.getGlobalSkillDirs().map((d) => path.resolve(d));
    const target = path.resolve(input.filePath);
    if (path.basename(target) !== "SKILL.md") {
      throw new Error("Global skill file must be named SKILL.md");
    }
    let validatedTarget: string | null = null;
    for (const base of allowedDirs) {
      if (!isContainedWithTrailingSep(base, target)) continue;
      const rel = path.relative(base, target);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      const checked = resolveInsideDir(base, rel);
      if (checked) {
        validatedTarget = checked;
        break;
      }
    }
    if (!validatedTarget) {
      throw new Error("Refused to write global skill outside allowed skill directories");
    }
    fs.mkdirSync(path.dirname(validatedTarget), { recursive: true });
    fs.writeFileSync(validatedTarget, input.content, "utf8");
  }

  async createSkill(input: {
    scope: "global" | "project";
    projectPath?: string | null;
    name: string;
    description: string;
    body: string;
  }): Promise<SkillEntry> {
    const slug = slugifyName(input.name);
    const md = `---\nname: ${slug}\ndescription: ${input.description.trim() || slug}\n---\n\n${input.body.trim() || `# ${input.name.trim()}\n\nDescribe the workflow steps here.`}\n`;

    if (input.scope === "project") {
      if (!input.projectPath) {
        throw new Error("No active project workspace for project-scoped skill");
      }
      const relPath = normalizeAndValidateProjectSkillRelPath(`.agents/skills/${slug}/SKILL.md`);
      await this.host.call("files.writeText", {
        projectPath: input.projectPath,
        relPath,
        content: md,
      });
      const filePath = path.resolve(input.projectPath, relPath);
      return {
        key: `project:${filePath}`,
        name: slug,
        description: input.description.trim() || slug,
        scope: "project",
        sourceDir: path.join(input.projectPath, ".agents/skills"),
        filePath,
        relPath,
        content: md,
        enabled: true,
      };
    }

    const globalBase = path.resolve(os.homedir(), ".agents", "skills");
    const targetDir = resolveInsideDir(globalBase, slug);
    if (!targetDir) {
      throw new Error(`Invalid skill name or target directory: ${slug}`);
    }
    const filePath = resolveInsideDir(targetDir, "SKILL.md");
    if (!filePath) {
      throw new Error("Refused to create global skill through symlink or reserved path");
    }
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(filePath, md, "utf8");
    return {
      key: `global:${filePath}`,
      name: slug,
      description: input.description.trim() || slug,
      scope: "global",
      sourceDir: globalBase,
      filePath,
      relPath: null,
      content: md,
      enabled: true,
    };
  }

  async importSkillFromDirectory(
    sourceFolder: string,
    scope: "global" | "project",
    projectPath?: string | null,
  ): Promise<SkillEntry> {
    if (!sourceFolder || sourceFolder.includes("\0") || UNC_PATH_RE.test(sourceFolder)) {
      throw new Error("Invalid or UNC source skill directory");
    }
    const srcSkillFile = resolveInsideDir(sourceFolder, "SKILL.md");
    if (!srcSkillFile || !fs.existsSync(srcSkillFile)) {
      throw new Error("Selected folder does not contain a valid SKILL.md file");
    }
    const content = fs.readFileSync(srcSkillFile, "utf8");
    const folderName = path.basename(sourceFolder);
    const { name, description } = parseSkillFrontmatter(content, folderName);
    const slug = slugifyName(name || folderName);

    if (scope === "project") {
      if (!projectPath) throw new Error("No active project workspace");
      const destBase = resolveInsideDir(projectPath, ".agents/skills");
      if (!destBase) throw new Error("Invalid project skills directory");
      const destDir = resolveInsideDir(destBase, slug);
      if (!destDir) throw new Error(`Invalid skill slug: ${slug}`);
      fs.mkdirSync(destDir, { recursive: true });
      fs.cpSync(sourceFolder, destDir, {
        recursive: true,
        force: true,
        filter: (src) => {
          try {
            return !fs.lstatSync(src).isSymbolicLink();
          } catch {
            return false;
          }
        },
      });
      const relPath = `.agents/skills/${slug}/SKILL.md`;
      const filePath = resolveInsideDir(destDir, "SKILL.md");
      if (!filePath) throw new Error("Imported SKILL.md path failed safety validation");
      return {
        key: `project:${filePath}`,
        name,
        description,
        scope: "project",
        sourceDir: destBase,
        filePath,
        relPath,
        content,
        enabled: true,
      };
    }

    const globalBase = path.resolve(os.homedir(), ".agents", "skills");
    const destDir = resolveInsideDir(globalBase, slug);
    if (!destDir) throw new Error(`Invalid skill slug: ${slug}`);
    fs.mkdirSync(destDir, { recursive: true });
    fs.cpSync(sourceFolder, destDir, {
      recursive: true,
      force: true,
      filter: (src) => {
        try {
          return !fs.lstatSync(src).isSymbolicLink();
        } catch {
          return false;
        }
      },
    });
    const filePath = resolveInsideDir(destDir, "SKILL.md");
    if (!filePath) throw new Error("Imported SKILL.md path failed safety validation");
    return {
      key: `global:${filePath}`,
      name,
      description,
      scope: "global",
      sourceDir: globalBase,
      filePath,
      relPath: null,
      content,
      enabled: true,
    };
  }

  // --- Global & Project Instructions ---

  getGlobalInstructionsContent(): string {
    try {
      return fs.existsSync(this.globalInstructionsPath)
        ? fs.readFileSync(this.globalInstructionsPath, "utf8")
        : "";
    } catch {
      return "";
    }
  }

  async getInstructions(
    projectId: string | null,
    preferredFile?: "AGENTS.md" | ".agy/instructions.md",
  ): Promise<InstructionsSnapshot> {
    const validPreferredFile = assertValidProjectInstructionFile(preferredFile);
    const globalContent = fs.existsSync(this.globalInstructionsPath)
      ? fs.readFileSync(this.globalInstructionsPath, "utf8")
      : "";

    if (!projectId) {
      return {
        globalPath: this.globalInstructionsPath,
        globalContent,
        projectId: null,
        projectEnabled: true,
        projectFile: validPreferredFile ?? "AGENTS.md",
        projectPath: null,
        projectContent: "",
      };
    }

    const projects = await this.host.call("project.list", { includeArchived: true });
    const proj = projects.find((p) => p.id === projectId);
    if (!proj) {
      return {
        globalPath: this.globalInstructionsPath,
        globalContent,
        projectId: null,
        projectEnabled: true,
        projectFile: validPreferredFile ?? "AGENTS.md",
        projectPath: null,
        projectContent: "",
      };
    }

    let chosenFile: "AGENTS.md" | ".agy/instructions.md" = validPreferredFile ?? "AGENTS.md";
    let projectContent = "";

    const readSafe = async (rel: string): Promise<string | null> => {
      try {
        const res = await this.host.call("files.readText", {
          projectPath: proj.rootPath,
          relPath: rel,
        });
        return res.content;
      } catch {
        return null;
      }
    };

    if (validPreferredFile) {
      projectContent = (await readSafe(validPreferredFile)) ?? "";
    } else {
      const agentsContent = await readSafe("AGENTS.md");
      if (agentsContent !== null) {
        chosenFile = "AGENTS.md";
        projectContent = agentsContent;
      } else {
        const agyContent = await readSafe(".agy/instructions.md");
        if (agyContent !== null) {
          chosenFile = ".agy/instructions.md";
          projectContent = agyContent;
        }
      }
    }

    return {
      globalPath: this.globalInstructionsPath,
      globalContent,
      projectId: proj.id,
      projectEnabled: proj.instructionsEnabled,
      projectFile: chosenFile,
      projectPath: proj.rootPath,
      projectContent,
    };
  }

  async saveInstructions(input: {
    scope: "global" | "project";
    projectId?: string | null;
    projectFile?: "AGENTS.md" | ".agy/instructions.md";
    content: string;
  }): Promise<InstructionsSnapshot> {
    const validProjectFile = assertValidProjectInstructionFile(input.projectFile);
    if (input.scope === "global") {
      fs.mkdirSync(path.dirname(this.globalInstructionsPath), { recursive: true });
      fs.writeFileSync(this.globalInstructionsPath, input.content, "utf8");
      return await this.getInstructions(input.projectId ?? null, validProjectFile);
    }

    if (!input.projectId) {
      throw new Error("Project ID is required to save project instructions");
    }
    const projects = await this.host.call("project.list", { includeArchived: true });
    const proj = projects.find((p) => p.id === input.projectId);
    if (!proj) throw new Error("Project not found");

    const relPath = validProjectFile ?? "AGENTS.md";
    await this.host.call("files.writeText", {
      projectPath: proj.rootPath,
      relPath,
      content: input.content,
    });
    return await this.getInstructions(proj.id, relPath);
  }
}
