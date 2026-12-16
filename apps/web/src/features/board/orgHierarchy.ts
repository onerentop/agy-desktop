import type { MemoryBotProfile } from "@agy-desktop/shared";

type OrgBot = Pick<MemoryBotProfile, "id" | "reportsToBotId">;

export interface OrgHierarchy<T extends OrgBot> {
  rootBots: T[];
  childrenByManagerId: Map<string, T[]>;
}

/**
 * Returns true when making `botId` report to `managerId` would create a reporting cycle
 * (self-report or any ancestor loop such as A -> B -> A).
 */
export function wouldCreateReportingCycle(
  bots: readonly OrgBot[],
  botId: string,
  managerId: string | null,
): boolean {
  if (!managerId) return false;
  if (managerId === botId) return true;
  const managerById = new Map(bots.map((b) => [b.id, b.reportsToBotId?.trim() || null] as const));
  const seen = new Set<string>();
  let cursor: string | null = managerId;
  while (cursor && !seen.has(cursor)) {
    if (cursor === botId) return true;
    seen.add(cursor);
    cursor = managerById.get(cursor) ?? null;
  }
  return false;
}

/**
 * Builds a strictly acyclic Org Chart forest. Reporting edges that would close a loop (possible via
 * imported blueprints or hand-edited config) are dropped so every Bot stays reachable from a root
 * and recursive rendering can never overflow the stack.
 */
export function buildOrgHierarchy<T extends OrgBot>(bots: readonly T[]): OrgHierarchy<T> {
  const idSet = new Set(bots.map((b) => b.id));
  const acceptedManagerOf = new Map<string, string>();
  const rootBots: T[] = [];
  const childrenByManagerId = new Map<string, T[]>();

  for (const bot of bots) {
    const mgr = bot.reportsToBotId?.trim() || null;
    let attached = false;
    if (mgr && mgr !== bot.id && idSet.has(mgr)) {
      // Walk up the already-accepted chain from the candidate manager; reaching `bot` means a cycle.
      let cursor: string | undefined = mgr;
      let closesCycle = false;
      const seen = new Set<string>();
      while (cursor && !seen.has(cursor)) {
        if (cursor === bot.id) {
          closesCycle = true;
          break;
        }
        seen.add(cursor);
        cursor = acceptedManagerOf.get(cursor);
      }
      if (!closesCycle) {
        acceptedManagerOf.set(bot.id, mgr);
        const list = childrenByManagerId.get(mgr);
        if (list) list.push(bot);
        else childrenByManagerId.set(mgr, [bot]);
        attached = true;
      }
    }
    if (!attached) rootBots.push(bot);
  }
  return { rootBots, childrenByManagerId };
}
