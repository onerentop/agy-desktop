import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { ToggleRow } from "./ToggleRow.tsx";

export function ConversationSection() {
  const { t } = useTranslation();

  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);

  return (
    <div className="flex flex-col gap-3">
      <ToggleRow
        label={t("showThinkingLabel")}
        description={t("showThinkingDesc")}
        checked={config.showThinking}
        onChange={(next) => void updateConfig({ showThinking: next })}
      />
      <ToggleRow
        label={t("autoCollapseThinkingLabel")}
        description={t("autoCollapseThinkingDesc")}
        checked={config.autoCollapseThinking}
        disabled={!config.showThinking}
        onChange={(next) => void updateConfig({ autoCollapseThinking: next })}
      />
      <ToggleRow
        label={t("autoTranslateThinkingLabel")}
        description={t("autoTranslateThinkingDesc")}
        checked={config.autoTranslateThinking !== false}
        disabled={!config.showThinking}
        onChange={(next) => void updateConfig({ autoTranslateThinking: next })}
      />
      <ToggleRow
        label={t("enterToSendLabel")}
        description={t("enterToSendDesc")}
        checked={config.enterToSend}
        onChange={(next) => void updateConfig({ enterToSend: next })}
      />
      <ToggleRow
        label={t("showFollowUpLabel")}
        description={t("showFollowUpDesc")}
        checked={config.showFollowUpSuggestions}
        onChange={(next) => void updateConfig({ showFollowUpSuggestions: next })}
      />
    </div>
  );
}
