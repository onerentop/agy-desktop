import i18n from "i18next";
import { initReactI18next } from "react-i18next";

const resources = {
  "zh-CN": {
    translation: {
      newSession: "新建会话",
      search: "搜索",
      projects: "项目工作区",
      temporary: "临时会话",
      addProject: "打开项目目录",
      settings: "设置",
      workPanel: "工作面板",
      review: "审查",
      files: "文件",
      preview: "预览",
      askPlaceholder: "输入任务指令，使用 / 调用命令，@ 引用项目文件...",
      send: "发送",
      stop: "停止",
      thinking: "思考过程",
      steps: "执行步骤",
      approvalRequired: "需要权限确认",
      allowOnce: "本次允许",
      allowSession: "本会话允许",
      deny: "拒绝",
      planReady: "执行计划待批准",
      approvePlan: "批准并开始执行",
      rejectPlan: "拒绝计划",
      connected: "Antigravity 已就绪",
      disconnected: "未登录 Antigravity",
    },
  },
  "en-US": {
    translation: {
      newSession: "New Session",
      search: "Search",
      projects: "Projects",
      temporary: "Temporary",
      addProject: "Open Project Folder",
      settings: "Settings",
      workPanel: "Work Panel",
      review: "Review",
      files: "Files",
      preview: "Preview",
      askPlaceholder: "Describe a task, use / for commands, @ for workspace files...",
      send: "Send",
      stop: "Stop",
      thinking: "Thinking",
      steps: "Steps",
      approvalRequired: "Permission Required",
      allowOnce: "Allow once",
      allowSession: "Allow for session",
      deny: "Deny",
      planReady: "Plan Awaiting Approval",
      approvePlan: "Approve & Execute",
      rejectPlan: "Reject Plan",
      connected: "Antigravity Ready",
      disconnected: "Sign in to Antigravity",
    },
  },
};

void i18n.use(initReactI18next).init({
  resources,
  lng: "zh-CN",
  fallbackLng: "en-US",
  interpolation: { escapeValue: false },
});

export { i18n };
