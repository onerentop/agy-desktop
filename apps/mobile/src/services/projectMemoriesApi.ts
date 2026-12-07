import type {
  CreateMentalModelInput,
  DeleteMentalModelInput,
  DistillSkillFromSessionInput,
  DistillSkillFromSessionResult,
  LongTermMemoryBankHealth,
  ProjectMemory,
} from "@agy-desktop/shared";
import type { MobileApiClient } from "./apiClient.ts";

export interface CreateProjectMemoryInput {
  projectId: string;
  title: string;
  content: string;
  enabled?: boolean;
}

export async function listProjectMemoriesRpc(
  client: MobileApiClient,
  projectId: string,
): Promise<ProjectMemory[]> {
  const res = await client.callRpc<ProjectMemory[]>("memories:list", [projectId]);
  return Array.isArray(res) ? res : [];
}

export async function createProjectMemoryRpc(
  client: MobileApiClient,
  input: CreateProjectMemoryInput,
): Promise<ProjectMemory> {
  return client.callRpc<ProjectMemory>("memories:create", [input]);
}

export async function getLongTermMemoryBankHealthRpc(
  client: MobileApiClient,
  bankId: string,
): Promise<LongTermMemoryBankHealth> {
  return client.callRpc<LongTermMemoryBankHealth>("longTermMemory:getBankHealth", [{ bankId }], {
    timeoutMs: 8_000,
  });
}

export async function distillSkillFromSessionRpc(
  client: MobileApiClient,
  input: DistillSkillFromSessionInput,
): Promise<DistillSkillFromSessionResult> {
  return client.callRpc<DistillSkillFromSessionResult>("skills:distillFromSession", [input], {
    timeoutMs: 35_000,
  });
}

export async function createLongTermMentalModelRpc(
  client: MobileApiClient,
  input: CreateMentalModelInput,
): Promise<{
  ok: boolean;
  mentalModelId?: string | null;
  operationId?: string | null;
  error?: string;
}> {
  return client.callRpc<{
    ok: boolean;
    mentalModelId?: string | null;
    operationId?: string | null;
    error?: string;
  }>("longTermMemory:createMentalModel", [input], { timeoutMs: 15_000 });
}

export async function deleteLongTermMentalModelRpc(
  client: MobileApiClient,
  input: DeleteMentalModelInput,
): Promise<{ ok: boolean; error?: string }> {
  return client.callRpc<{ ok: boolean; error?: string }>("longTermMemory:deleteMentalModel", [
    input,
  ]);
}
