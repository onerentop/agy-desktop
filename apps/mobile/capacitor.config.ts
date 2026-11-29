import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.agydesktop.mobile",
  appName: "AGY Remote",
  webDir: "dist",
  server: {
    androidScheme: "http",
    iosScheme: "capacitor",
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: "#F6F7F9",
  },
  ios: {
    backgroundColor: "#F6F7F9",
    contentInset: "never",
    allowsLinkPreview: false,
    scrollEnabled: false,
    preferredContentMode: "mobile",
  },
};

export default config;
