import type { BotEventTriggerUpsertInput } from "@agy-desktop/shared";
import type { EventTriggerService } from "../eventTriggerService.ts";
import type { IpcHandlerContext } from "./context.ts";

export function registerEventTriggerHandlers(
  ctx: Pick<IpcHandlerContext, "handleTrusted" | "recordAudit">,
  eventTriggers: EventTriggerService,
): void {
  const { handleTrusted, recordAudit } = ctx;

  handleTrusted("eventTriggers:list", () => {
    return eventTriggers.listTriggers();
  });

  handleTrusted("eventTriggers:upsert", (_ev, input: BotEventTriggerUpsertInput) => {
    const result = eventTriggers.upsertTrigger(input);
    recordAudit(
      "event_trigger",
      input.id ? "event_trigger.update" : "event_trigger.create",
      `${input.id ? "Updated" : "Created"} event trigger "${result.trigger.name}" (${result.trigger.kind})`,
      {
        triggerId: result.trigger.id,
        kind: result.trigger.kind,
        botId: result.trigger.botId,
        enabled: result.trigger.enabled,
      },
    );
    return result;
  });

  handleTrusted("eventTriggers:delete", (_ev, id: string) => {
    const res = eventTriggers.deleteTrigger(id);
    if (res.ok) {
      recordAudit("event_trigger", "event_trigger.delete", `Deleted event trigger ${id}`, {
        triggerId: id,
      });
    }
    return res;
  });

  handleTrusted("eventTriggers:testFire", (_ev, input: { id: string; payload?: string }) => {
    return eventTriggers.testFireTrigger(input);
  });
}
