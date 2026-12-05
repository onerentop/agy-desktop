import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en } from "./locales/en.ts";
import { zhCN } from "./locales/zh-CN.ts";

const resources = {
  "zh-CN": {
    translation: zhCN,
  },
  "en-US": {
    translation: en,
  },
};

void i18n.use(initReactI18next).init({
  resources,
  lng: "zh-CN",
  fallbackLng: "en-US",
  interpolation: { escapeValue: false },
});

export { i18n };
