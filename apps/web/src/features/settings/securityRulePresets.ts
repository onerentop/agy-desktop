import type { PermissionRuleEffect, PermissionRuleToolKind } from "@agy-desktop/shared";

export interface PresetRuleDef {
  effect: PermissionRuleEffect;
  toolKind: PermissionRuleToolKind;
  pattern: string;
  priority: number;
  description: string;
}

export interface SecurityPresetPack {
  id: string;
  labelKey: string;
  descKey: string;
  badgeEffect: PermissionRuleEffect;
  featured?: boolean;
  previewKey?: string;
  rules: PresetRuleDef[];
}

export const SECURITY_PRESET_PACKS: SecurityPresetPack[] = [
  {
    id: "preset-hassle-free-dev",
    labelKey: "secPresetHassleFreeDevTitle",
    descKey: "secPresetHassleFreeDevDesc",
    previewKey: "secPresetHassleFreeDevPreview",
    badgeEffect: "allow",
    featured: true,
    rules: [
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/.env*",
        priority: 10,
        description: "Block reading .env credential files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/*.pem",
        priority: 10,
        description: "Block reading PEM private key / certificate files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/*.key",
        priority: 10,
        description: "Block reading .key private key files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/id_rsa*",
        priority: 10,
        description: "Block reading SSH id_rsa key files",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "rm -rf *",
        priority: 10,
        description: "Block destructive recursive deletion",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "git push --force*",
        priority: 10,
        description: "Block destructive git force push",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "git reset --hard*",
        priority: 10,
        description: "Block destructive git hard reset",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "git clean -fd*",
        priority: 10,
        description: "Block destructive git clean of untracked files",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "Remove-Item *-Recurse*",
        priority: 10,
        description: "Block destructive recursive PowerShell deletion",
      },
      {
        effect: "ask",
        toolKind: "execute",
        pattern: "git push*",
        priority: 30,
        description: "Always require confirmation before pushing to remote",
      },
      {
        effect: "allow",
        toolKind: "*",
        pattern: "*",
        priority: 100,
        description: "Auto-allow routine edits and commands not matched by Deny/Ask guardrails",
      },
    ],
  },
  {
    id: "preset-block-secrets",
    labelKey: "secPresetBlockSecretsTitle",
    descKey: "secPresetBlockSecretsDesc",
    badgeEffect: "deny",
    rules: [
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/.env*",
        priority: 10,
        description: "Block reading .env credential files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/*.pem",
        priority: 10,
        description: "Block reading PEM private key / certificate files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/*.key",
        priority: 10,
        description: "Block reading .key private key files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/id_rsa*",
        priority: 10,
        description: "Block reading SSH id_rsa key files",
      },
    ],
  },
  {
    id: "preset-block-destructive",
    labelKey: "secPresetBlockDestructiveTitle",
    descKey: "secPresetBlockDestructiveDesc",
    badgeEffect: "deny",
    rules: [
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "rm -rf *",
        priority: 10,
        description: "Block destructive recursive deletion",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "git push --force*",
        priority: 10,
        description: "Block destructive git force push",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "git reset --hard*",
        priority: 10,
        description: "Block destructive git hard reset",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "Remove-Item *-Recurse*",
        priority: 10,
        description: "Block destructive recursive PowerShell deletion",
      },
    ],
  },
  {
    id: "preset-ask-git-push",
    labelKey: "secPresetAskGitPushTitle",
    descKey: "secPresetAskGitPushDesc",
    badgeEffect: "ask",
    rules: [
      {
        effect: "ask",
        toolKind: "execute",
        pattern: "git push*",
        priority: 30,
        description: "Always require confirmation before pushing to remote",
      },
    ],
  },
  {
    id: "preset-allow-safe-dev",
    labelKey: "secPresetAllowSafeDevTitle",
    descKey: "secPresetAllowSafeDevDesc",
    badgeEffect: "allow",
    rules: [
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "pnpm test*",
        priority: 80,
        description: "Auto-approve pnpm test runs",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "pnpm typecheck*",
        priority: 80,
        description: "Auto-approve pnpm typecheck runs",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "cargo test*",
        priority: 80,
        description: "Auto-approve Rust cargo test runs",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "git status*",
        priority: 80,
        description: "Auto-approve read-only git status",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "git diff*",
        priority: 80,
        description: "Auto-approve read-only git diff",
      },
    ],
  },
];
