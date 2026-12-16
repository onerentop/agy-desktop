import { z } from "zod";
import { type ModelOption, PermissionModeSchema } from "./common.ts";
import {
  buildDevAutonomousSquadPreset,
  type DevAutonomousSquadBundle,
  type DevSquadGroupPlan,
  type DevSquadPresetOptions,
  type DevSquadRoutinePlan,
} from "./devTeamPresets.ts";
import { type MemoryBotProfile, MemoryBotProfileSchema, previewBotBankId } from "./memory.ts";
import {
  GroupDiscussionPolicySchema,
  type VisualWorkflowUpsertInput,
  WorkflowEdgeSchema,
  WorkflowExecutionModeSchema,
  WorkflowNodeSchema,
} from "./workflow.ts";

export type CompanyBlueprintId =
  | "dev-autonomous-squad"
  | "security-red-blue-audit"
  | "research-product-studio";

export interface CompanyBlueprintMeta {
  id: CompanyBlueprintId;
  nameZh: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  botCount: number;
  groupCount: number;
}

export const COMPANY_BLUEPRINT_CATALOG: readonly CompanyBlueprintMeta[] = [
  {
    id: "dev-autonomous-squad",
    nameZh: "软件研发自主排雷公司",
    nameEn: "Autonomous Dev & Bugfix Company",
    taglineZh: "CTO 决策官 + Bug 猎手 + 全栈主程 + QA 门禁 + 安全盲审（跨模型闭环修 Bug）",
    taglineEn: "CTO Arbiter + Bug Hunter + Full-Stack Fixer + QA Gatekeeper + Security Architect",
    botCount: 5,
    groupCount: 2,
  },
  {
    id: "security-red-blue-audit",
    nameZh: "安全红蓝对抗审计室",
    nameEn: "Red-Blue Security Audit Firm",
    taglineZh: "CISO 首席安全官 + 红队攻击猎手 + 蓝队加固主程 + 合规验证官（OWASP 深度攻防）",
    taglineEn: "CISO + Red-Team Hunter + Blue-Team Hardener + Compliance Verifier",
    botCount: 4,
    groupCount: 2,
  },
  {
    id: "research-product-studio",
    nameZh: "产品调研与增长研究小组",
    nameEn: "Product Research & Strategy Studio",
    taglineZh: "研究总监 + 竞品情报官 + 方案架构师 + 批判评审官（双盲研究 + 决策收敛）",
    taglineEn: "Research Director + Competitive Intel + Solution Architect + Critical Reviewer",
    botCount: 4,
    groupCount: 2,
  },
];

function pickModel(
  preferredIds: readonly string[],
  cachedModels: readonly ModelOption[] | undefined,
): string | null {
  if (!cachedModels || cachedModels.length === 0) return null;
  const available = new Set(cachedModels.map((m) => m.id));
  for (const id of preferredIds) {
    if (available.has(id)) return id;
  }
  return null;
}

function resolveKnowledge(options: DevSquadPresetOptions): string[] {
  const out: string[] = [];
  const push = (raw: string | null | undefined) => {
    const clean = raw?.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };
  if (options.knowledgePaths && options.knowledgePaths.length > 0) {
    for (const p of options.knowledgePaths) push(p);
  } else if (options.projectRootPath?.trim()) {
    const rootClean = options.projectRootPath.trim().replace(/[\\/]+$/, "");
    const sep = rootClean.includes("\\") ? "\\" : "/";
    push(`${rootClean}${sep}AGENTS.md`);
  }
  return out;
}

function buildSecurityRedBlueBlueprint(options: DevSquadPresetOptions): DevAutonomousSquadBundle {
  const now = options.now ?? Date.now();
  const prefix = options.bankPrefix?.trim() || "agy";
  const projectLabel = options.projectName.trim() || "Workspace";
  const knowledgePaths = resolveKnowledge(options);
  const models = options.cachedModels;

  const makeBot = (
    spec: Omit<
      MemoryBotProfile,
      "bankId" | "createdAt" | "updatedAt" | "isDefault" | "paused" | "monthlyBudgetUsd"
    >,
  ): MemoryBotProfile => ({
    ...spec,
    monthlyBudgetUsd: null,
    paused: false,
    isDefault: false,
    bankId: previewBotBankId(spec.id, prefix),
    createdAt: now,
    updatedAt: now,
  });

  const ciso = makeBot({
    id: "sec-ciso",
    name: "首席安全官",
    roleTitle: "CISO · 安全终审与定级",
    reportsToBotId: null,
    description: "安全审计室总控：按 OWASP Web/Agentic Top 10 定级漏洞、分派蓝队加固并终审签收。",
    avatar: "security",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["claude-opus-5-5", "gemini-4-neon"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "auto",
    sandboxPolicy: "inherit",
    allowBuiltinMcp: true,
    pinnedNotes: [
      "严格按 高危/中危/低危 分级，必须附真实文件路径与行号证据。",
      "未获董事会（用户）批准严禁修改生产密钥或执行 git push。",
    ],
    knowledgePaths: [...knowledgePaths],
    systemPrompt:
      "你是「首席安全官（CISO）」，负责统筹红队漏洞挖掘、蓝队最小安全加固与合规验证官复测；每次裁决以 [CONTINUE_FIX] / [LGTM] / [ESCALATE_HUMAN] 结尾。",
    mission: "持续维护项目威胁模型、安全修复闭环与零回归红线。",
    starterPrompts: ["统筹一轮全仓 OWASP 安全红蓝对抗审计并自动加固所有高危项"],
    disposition: { skepticism: 5, literalism: 5, empathy: 1 },
    pinned: true,
  });

  const redTeam = makeBot({
    id: "sec-red-hunter",
    name: "红队渗透猎手",
    roleTitle: "Red Team · 攻击面挖掘",
    reportsToBotId: "sec-ciso",
    description:
      "只读攻击面审计专家：专挖鉴权绕过、SSRF、命令注入、路径遍历、凭据泄露与提示词注入。",
    avatar: "hunter",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["gemini-4-neon", "claude-opus-5-5"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "ask",
    sandboxPolicy: "read-only",
    allowBuiltinMcp: false,
    pinnedNotes: ["只读角色：绝不修改源码，每条漏洞必须给出攻击路径与 file:line 证据。"],
    knowledgePaths: [...knowledgePaths],
    systemPrompt:
      "你是「红队渗透猎手」，站在攻击者视角只读审计鉴权、输入校验、进程调用与秘密存储，输出可复现 PoC 路径与最小修复建议；无高/中危则回复 [NO_BLOCKING_BUGS]。",
    mission: "沉淀项目攻击面清单与历史漏洞变体。",
    starterPrompts: ["排查所有 HTTP/IPC/Webhook 接口是否存在越权、SSRF 或注入漏洞"],
    disposition: { skepticism: 5, literalism: 5, empathy: 1 },
    pinned: true,
  });

  const blueTeam = makeBot({
    id: "sec-blue-hardener",
    name: "蓝队加固主程",
    roleTitle: "Blue Team · 最小安全加固",
    reportsToBotId: "sec-ciso",
    description: "安全修复与加固工程师：针对红队实锤漏洞实施 fail-closed 最小修复并补安全单测。",
    avatar: "fixer",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["claude-sonnet-5-5", "claude-opus-5-5"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "auto",
    sandboxPolicy: options.fixerUseWorktree ? "worktree" : "inherit",
    allowBuiltinMcp: true,
    pinnedNotes: ["坚持 fail-closed 默认拒绝原则，每次加固必须补负面安全回归测试。"],
    knowledgePaths: [...knowledgePaths],
    systemPrompt:
      "你是「蓝队加固主程」，严格按首席安全官定级的漏洞清单实施最小安全加固并补充负面回归单测，确保 typecheck/test 全部通过。",
    mission: "将红队报告转化为零回归的确定性安全补丁。",
    starterPrompts: ["针对红队高危漏洞单实施 fail-closed 最小加固并补单测"],
    disposition: { skepticism: 4, literalism: 5, empathy: 1 },
    pinned: true,
  });

  const verifier = makeBot({
    id: "sec-compliance-qa",
    name: "合规验收官",
    roleTitle: "Security QA · 复测验收",
    reportsToBotId: "sec-ciso",
    description: "独立复测官：复核安全补丁 Diff、执行安全单测与静态门禁，合格签 [LGTM]。",
    avatar: "verifier",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["gemini-4-hydrogen", "gemini-4-neon"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "auto",
    sandboxPolicy: "inherit",
    allowBuiltinMcp: false,
    pinnedNotes: ["必须实际运行测试与静态检查，严禁仅凭口头描述签发 LGTM。"],
    knowledgePaths: [...knowledgePaths],
    systemPrompt:
      "你是「合规验收官」，独立核查蓝队安全补丁是否彻底封堵攻击路径、未引入功能回归且全部单测通过；不通过回复 [CHANGES_REQUESTED]，通过回复 [LGTM]。",
    mission: "把关每一份安全补丁的真实有效性。",
    starterPrompts: ["复测当前安全补丁与回归单测，确认无绕过路径"],
    disposition: { skepticism: 5, literalism: 5, empathy: 1 },
    pinned: false,
  });

  const groups: DevSquadGroupPlan[] = [
    {
      key: "security-red-blue-warroom",
      title: `红蓝对抗加固作战室 · ${projectLabel}`,
      projectId: options.projectId,
      primaryBotId: ciso.id,
      participantBotIds: [redTeam.id, blueTeam.id, verifier.id, ciso.id],
      permissionMode: "auto",
      policy: { mode: "roundtable", maxRounds: 4 },
      description: "自动推进红队挖掘 → 蓝队加固 → 合规复测 → CISO 签收（见 LGTM 提前收敛）。",
    },
    {
      key: "security-blind-tribunal",
      title: `安全双盲评审厅 · ${projectLabel}`,
      projectId: options.projectId,
      primaryBotId: ciso.id,
      participantBotIds: [redTeam.id, verifier.id, ciso.id],
      permissionMode: "ask",
      policy: { mode: "independent_review", maxRounds: 2 },
      description: "并发双盲安全审计：第 1 轮真并发背靠背找漏洞，第 2 轮交叉核验定级。",
    },
  ];

  const workflow: VisualWorkflowUpsertInput = {
    name: `红蓝安全对抗加固闭环 · ${projectLabel}`,
    description: "红队只读挖掘 → CISO 定级 → 蓝队最小加固（重试 2 次）⇄ 合规验收官复测收敛。",
    projectId: options.projectId,
    executionMode: "manual",
    nodes: [
      {
        id: "wf-red",
        kind: "bot",
        label: "1. 红队渗透猎手",
        sessionId: null,
        botId: redTeam.id,
        x: 60,
        y: 120,
      },
      {
        id: "wf-ciso",
        kind: "bot",
        label: "2. 首席安全官",
        sessionId: null,
        botId: ciso.id,
        x: 340,
        y: 120,
      },
      {
        id: "wf-blue",
        kind: "bot",
        label: "3. 蓝队加固主程",
        sessionId: null,
        botId: blueTeam.id,
        x: 640,
        y: 120,
      },
      {
        id: "wf-secqa",
        kind: "bot",
        label: "4. 合规验收官",
        sessionId: null,
        botId: verifier.id,
        x: 940,
        y: 120,
      },
    ],
    edges: [
      {
        id: "e-r-c",
        sourceId: "wf-red",
        targetId: "wf-ciso",
        relation: "handoff",
        condition: "on_success",
        instruction: "按 OWASP 严重度定级并确定最小加固清单。",
        maxRounds: 1,
        maxRetries: 0,
      },
      {
        id: "e-c-b",
        sourceId: "wf-ciso",
        targetId: "wf-blue",
        relation: "handoff",
        condition: "on_success",
        instruction: "实施 fail-closed 加固并补安全单测。",
        maxRounds: 1,
        maxRetries: 2,
      },
      {
        id: "e-b-q",
        sourceId: "wf-blue",
        targetId: "wf-secqa",
        relation: "handoff",
        condition: "on_success",
        instruction: "实跑全部测试与安全复核，输出 [LGTM] 或 [CHANGES_REQUESTED]。",
        maxRounds: 1,
        maxRetries: 1,
      },
      {
        id: "e-b-q-loop",
        sourceId: "wf-blue",
        targetId: "wf-secqa",
        relation: "review_loop",
        condition: "on_success",
        instruction: "复核蓝队返工补丁，全部通过输出 LGTM。",
        maxRounds: 4,
        maxRetries: 0,
      },
    ],
  };

  const routine: DevSquadRoutinePlan = {
    name: `每日安全攻击面巡检 · ${projectLabel}`,
    projectId: options.projectId,
    botId: ciso.id,
    permissionMode: "auto",
    timeOfDay: "04:00",
    enabled: false,
    prompt:
      "巡检近期改动的安全边界（鉴权/SSRF/注入/凭据）；无新增风险回复 NO_REPLY，有高危隐患立即输出报告或实施最小加固。",
  };

  return { bots: [ciso, redTeam, blueTeam, verifier], groups, workflow, routine };
}

function buildResearchProductBlueprint(options: DevSquadPresetOptions): DevAutonomousSquadBundle {
  const now = options.now ?? Date.now();
  const prefix = options.bankPrefix?.trim() || "agy";
  const projectLabel = options.projectName.trim() || "Workspace";
  const knowledgePaths = resolveKnowledge(options);
  const models = options.cachedModels;

  const makeBot = (
    spec: Omit<
      MemoryBotProfile,
      "bankId" | "createdAt" | "updatedAt" | "isDefault" | "paused" | "monthlyBudgetUsd"
    >,
  ): MemoryBotProfile => ({
    ...spec,
    monthlyBudgetUsd: null,
    paused: false,
    isDefault: false,
    bankId: previewBotBankId(spec.id, prefix),
    createdAt: now,
    updatedAt: now,
  });

  const director = makeBot({
    id: "res-director",
    name: "研究总监",
    roleTitle: "VP Product · 战略拍板",
    reportsToBotId: null,
    description: "产品研究总控：拆解调研问题、综合情报与架构方案并输出可执行 MVP 路线图。",
    avatar: "arbiter",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["claude-opus-5-5", "gemini-4-neon"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "ask",
    sandboxPolicy: "read-only",
    allowBuiltinMcp: true,
    pinnedNotes: ["所有结论必须区分已证实事实与合理推测，优先给出可落地的 P0/P1 排序。"],
    knowledgePaths: [...knowledgePaths],
    systemPrompt:
      "你是「研究总监」，负责统筹竞品情报官、方案架构师与批判评审官，输出高信噪比决策简报并以 [LGTM] 收敛。",
    mission: "沉淀产品定位、竞品格局与路线图决策依据。",
    starterPrompts: ["围绕当前产品规划一轮竞品对标与下一版本高杠杆特性路线图"],
    disposition: { skepticism: 4, literalism: 4, empathy: 3 },
    pinned: true,
  });

  const intel = makeBot({
    id: "res-intel",
    name: "竞品情报官",
    roleTitle: "Market Intel · 行业调研",
    reportsToBotId: "res-director",
    description: "外部标杆与开源生态情报专家：收集主流产品做法、优缺点与真实用户痛点。",
    avatar: "hunter",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["gemini-4-neon", "gemini-4-hydrogen"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "ask",
    sandboxPolicy: "read-only",
    allowBuiltinMcp: true,
    pinnedNotes: ["提供具体项目名与机制拆解，拒绝空泛行业套话。"],
    knowledgePaths: [...knowledgePaths],
    systemPrompt: "你是「竞品情报官」，专精开源与商业标杆横向对比，输出结构化差异矩阵与关键洞察。",
    mission: "持续追踪同类开源/商业产品的演进趋势。",
    starterPrompts: ["横向对比当前领域 Top 5 开源项目的架构与用户痛点"],
    disposition: { skepticism: 3, literalism: 5, empathy: 2 },
    pinned: true,
  });

  const architect = makeBot({
    id: "res-architect",
    name: "方案架构师",
    roleTitle: "Solution Architect · 蓝图设计",
    reportsToBotId: "res-director",
    description: "产品技术方案设计师：将用户需求与竞品启发转化为最小可行落地方案与数据结构。",
    avatar: "fixer",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["claude-sonnet-5-5", "claude-opus-5-5"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "ask",
    sandboxPolicy: "read-only",
    allowBuiltinMcp: false,
    pinnedNotes: ["坚持复用既有模块、最小侵入与清晰契约边界。"],
    knowledgePaths: [...knowledgePaths],
    systemPrompt:
      "你是「方案架构师」，负责把研究发现转化为清晰的模块拆分、接口契约与分期落地计划。",
    mission: "沉淀高性价比的技术方案模板。",
    starterPrompts: ["结合现有仓库架构设计该特性的最小可行落地方案"],
    disposition: { skepticism: 3, literalism: 5, empathy: 2 },
    pinned: true,
  });

  const critic = makeBot({
    id: "res-critic",
    name: "批判评审官",
    roleTitle: "Devil's Advocate · 风险挑刺",
    reportsToBotId: "res-director",
    description: "反方挑战者：专挑方案里的伪需求、复杂度陷阱、隐性成本与边缘失败场景。",
    avatar: "verifier",
    memoryEnabled: true,
    backendId: null,
    modelId: pickModel(["gemini-4-hydrogen", "claude-opus-5-5"], models),
    enabledSkills: null,
    enabledMcpServers: null,
    maxPermissionMode: "ask",
    sandboxPolicy: "read-only",
    allowBuiltinMcp: false,
    pinnedNotes: ["绝不附和共识，必须指出至少 2 个真实落地风险或给出明确 [LGTM]。"],
    knowledgePaths: [...knowledgePaths],
    systemPrompt: "你是「批判评审官」，专门压力测试产品与技术提案的薄弱环节，防止过度设计。",
    mission: "守住 ROI 与产品简洁度底线。",
    starterPrompts: ["对当前方案做一轮反方压力测试，找出最容易踩坑的环节"],
    disposition: { skepticism: 5, literalism: 4, empathy: 1 },
    pinned: false,
  });

  const groups: DevSquadGroupPlan[] = [
    {
      key: "research-blind-council",
      title: `产品战略双盲评审会 · ${projectLabel}`,
      projectId: options.projectId,
      primaryBotId: director.id,
      participantBotIds: [intel.id, architect.id, critic.id, director.id],
      permissionMode: "ask",
      policy: { mode: "independent_review", maxRounds: 2 },
      description: "第 1 轮真并发独立出方案与挑刺，第 2 轮交叉辩论并由研究总监拍板定稿。",
    },
    {
      key: "research-roundtable",
      title: `增长与方案圆桌室 · ${projectLabel}`,
      projectId: options.projectId,
      primaryBotId: director.id,
      participantBotIds: [intel.id, architect.id, director.id],
      permissionMode: "ask",
      policy: { mode: "roundtable", maxRounds: 3 },
      description: "3 轮聚焦方案打磨圆桌，达成共识签发 [LGTM] 即提前收敛。",
    },
  ];

  const workflow: VisualWorkflowUpsertInput = {
    name: `竞品调研到落地 PRD 流水线 · ${projectLabel}`,
    description: "竞品情报官调研 → 方案架构师出蓝图 → 批判评审官压力测试 → 研究总监终稿定版。",
    projectId: options.projectId,
    executionMode: "manual",
    nodes: [
      {
        id: "wf-intel",
        kind: "bot",
        label: "1. 竞品情报官",
        sessionId: null,
        botId: intel.id,
        x: 60,
        y: 120,
      },
      {
        id: "wf-arch",
        kind: "bot",
        label: "2. 方案架构师",
        sessionId: null,
        botId: architect.id,
        x: 340,
        y: 120,
      },
      {
        id: "wf-critic",
        kind: "bot",
        label: "3. 批判评审官",
        sessionId: null,
        botId: critic.id,
        x: 640,
        y: 120,
      },
      {
        id: "wf-dir",
        kind: "bot",
        label: "4. 研究总监",
        sessionId: null,
        botId: director.id,
        x: 940,
        y: 120,
      },
    ],
    edges: [
      {
        id: "e-i-a",
        sourceId: "wf-intel",
        targetId: "wf-arch",
        relation: "handoff",
        condition: "on_success",
        instruction: "基于竞品情报输出最小落地方案。",
        maxRounds: 1,
        maxRetries: 0,
      },
      {
        id: "e-a-c",
        sourceId: "wf-arch",
        targetId: "wf-critic",
        relation: "handoff",
        condition: "on_success",
        instruction: "挑出伪需求、成本陷阱与边界风险。",
        maxRounds: 1,
        maxRetries: 0,
      },
      {
        id: "e-c-d",
        sourceId: "wf-critic",
        targetId: "wf-dir",
        relation: "handoff",
        condition: "on_success",
        instruction: "综合各方意见拍板最终 MVP 路线图。",
        maxRounds: 1,
        maxRetries: 0,
      },
    ],
  };

  const routine: DevSquadRoutinePlan = {
    name: `每周行业动态速递 · ${projectLabel}`,
    projectId: options.projectId,
    botId: director.id,
    permissionMode: "ask",
    timeOfDay: "09:00",
    enabled: false,
    prompt: "盘点当前赛道近期关键动态与对本项目的启发；无重大变化回复 NO_REPLY。",
  };

  return { bots: [director, intel, architect, critic], groups, workflow, routine };
}

/**
 * Builds a complete multi-bot company blueprint (Org Chart + Groups + Visual Workflow + Routine).
 */
export function buildCompanyBlueprintPreset(
  blueprintId: CompanyBlueprintId,
  options: DevSquadPresetOptions,
): DevAutonomousSquadBundle {
  switch (blueprintId) {
    case "security-red-blue-audit":
      return buildSecurityRedBlueBlueprint(options);
    case "research-product-studio":
      return buildResearchProductBlueprint(options);
    default:
      return buildDevAutonomousSquadPreset(options);
  }
}

const ExportedGroupPlanSchema = z.object({
  key: z.string().min(1).max(80),
  title: z.string().min(1).max(120),
  primaryBotId: z.string().min(1).max(64),
  participantBotIds: z.array(z.string().min(1).max(64)).min(2).max(6),
  permissionMode: PermissionModeSchema.default("auto"),
  policy: GroupDiscussionPolicySchema.default({ mode: "roundtable", maxRounds: 3 }),
  description: z.string().max(400).default(""),
});

const ExportedRoutinePlanSchema = z.object({
  name: z.string().min(1).max(120),
  botId: z.string().min(1).max(64),
  permissionMode: PermissionModeSchema.default("auto"),
  timeOfDay: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("03:00"),
  prompt: z.string().min(1).max(4000),
  enabled: z.boolean().default(false),
});

const ExportedWorkflowSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  executionMode: WorkflowExecutionModeSchema.default("manual"),
  nodes: z.array(WorkflowNodeSchema).max(32).default([]),
  edges: z.array(WorkflowEdgeSchema).max(64).default([]),
});

export const CompanyBlueprintBundleSchema = z.object({
  format: z.literal("agy-company-blueprint"),
  version: z.literal(1),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional().default(""),
  exportedAt: z.number().int().optional(),
  bots: z.array(MemoryBotProfileSchema).min(1).max(16),
  groups: z.array(ExportedGroupPlanSchema).max(8).default([]),
  workflow: ExportedWorkflowSchema.optional(),
  routine: ExportedRoutinePlanSchema.optional(),
});

export type ExportedCompanyBlueprintBundle = z.infer<typeof CompanyBlueprintBundleSchema>;

export function exportCompanyBlueprintJson(
  bundle: DevAutonomousSquadBundle,
  meta: { name: string; description?: string },
): string {
  const payload: ExportedCompanyBlueprintBundle = {
    format: "agy-company-blueprint",
    version: 1,
    name: meta.name.trim() || "Custom AI Company Blueprint",
    description: (meta.description ?? "").trim(),
    exportedAt: Date.now(),
    bots: bundle.bots.map((b) => ({ ...b, isDefault: false })),
    groups: bundle.groups.map((g) => ({
      key: g.key,
      title: g.title,
      primaryBotId: g.primaryBotId,
      participantBotIds: g.participantBotIds,
      permissionMode: g.permissionMode,
      policy: g.policy,
      description: g.description,
    })),
    workflow: {
      name: bundle.workflow.name,
      description: bundle.workflow.description ?? "",
      executionMode: bundle.workflow.executionMode ?? "manual",
      nodes: bundle.workflow.nodes,
      edges: bundle.workflow.edges,
    },
    routine: {
      name: bundle.routine.name,
      botId: bundle.routine.botId,
      permissionMode: bundle.routine.permissionMode,
      timeOfDay: bundle.routine.timeOfDay,
      prompt: bundle.routine.prompt,
      enabled: bundle.routine.enabled,
    },
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Parses and validates an imported `agy-company-blueprint` JSON file and binds it to the target project.
 */
export function parseCompanyBlueprintJson(
  rawJson: string,
  options: { projectId: string | null; bankPrefix?: string; now?: number },
):
  | {
      ok: true;
      name: string;
      description: string;
      bundle: DevAutonomousSquadBundle;
    }
  | {
      ok: false;
      error: string;
    } {
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const res = CompanyBlueprintBundleSchema.safeParse(parsedRaw);
  if (!res.success) {
    const firstIssue = res.error.issues[0];
    return {
      ok: false,
      error:
        `蓝图格式校验失败：${firstIssue?.path.join(".") || "root"} ${firstIssue?.message ?? ""}`.trim(),
    };
  }
  const data = res.data;
  const now = options.now ?? Date.now();
  const prefix = options.bankPrefix?.trim() || "agy";
  const bots = data.bots.map((b) => ({
    ...b,
    isDefault: false,
    bankId: b.bankId?.trim() || previewBotBankId(b.id, prefix),
    createdAt: b.createdAt || now,
    updatedAt: now,
  }));
  const firstBotId = bots[0]?.id ?? "dev-arbiter";
  const groups: DevSquadGroupPlan[] = data.groups.map((g) => ({
    ...g,
    projectId: options.projectId,
  }));
  const workflow: VisualWorkflowUpsertInput = data.workflow
    ? { ...data.workflow, projectId: options.projectId }
    : {
        name: `${data.name} · 工作流`,
        description: data.description,
        projectId: options.projectId,
        executionMode: "manual",
        nodes: [],
        edges: [],
      };
  const routine: DevSquadRoutinePlan = data.routine
    ? { ...data.routine, projectId: options.projectId }
    : {
        name: `${data.name} · 定时巡检`,
        projectId: options.projectId,
        botId: firstBotId,
        permissionMode: "auto",
        timeOfDay: "03:00",
        prompt: "执行例行项目巡检，无异常回复 NO_REPLY。",
        enabled: false,
      };
  return {
    ok: true,
    name: data.name,
    description: data.description,
    bundle: { bots, groups, workflow, routine },
  };
}
