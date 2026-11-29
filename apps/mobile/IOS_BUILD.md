# AGY Remote · iOS 原生端构建与安装指南

`apps/mobile` 基于 Capacitor 6 与 Android 端 100% 共享 React 19 / 晨雾瓷白 UI / 状态管理与全部协议逻辑，并在 `apps/mobile/ios/App/App/` 下实现了与 Android 对等的 Swift 原生插件：

- `AgyNativePlugin.swift`：免 CORS `nativeFetch`（`URLSession`）、原生 SSE 流（`URLSessionDataDelegate`）、本地审批通知（`UNUserNotificationCenter`）、Taptic Engine 震动（`UIImpactFeedbackGenerator`）以及 **AVFoundation 原生二维码扫描器**。
- `AgyViewController.swift`：继承 `CAPBridgeViewController`，注册 `AgyNativePlugin`，设置晨雾瓷白 `#F6F7F9` 顶底背景与深色状态栏文字。
- `Info.plist`：已配置 `NSLocalNetworkUsageDescription`（局域网访问权限）、`NSCameraUsageDescription`（扫码权限）、`NSAppTransportSecurity`（允许局域网 HTTP）与 `agy://` 深链 Scheme。

## 方式一：在 macOS + Xcode 上本地真机运行（推荐）

前提：macOS、Xcode 15+、CocoaPods（`brew install cocoapods`）、Node.js 22+ 与 pnpm。

```bash
# 1. 在仓库根目录安装依赖并构建移动端 Web 资源
pnpm install
pnpm --filter @agy-desktop/mobile build

# 2. 同步 Web 资源与 CocoaPods 依赖到 iOS 工程
pnpm --filter @agy-desktop/mobile run cap:sync:ios

# 3. 用 Xcode 打开工作区（注意打开 .xcworkspace 而非 .xcodeproj）
open apps/mobile/ios/App/App.xcworkspace
```

在 Xcode 中选择 `App` Target → `Signing & Capabilities` 勾选 `Automatically manage signing` 并选择你的 Apple ID（免费个人账号即可真机调试）→ 连接 iPhone 点击 Run（⌘R）。

## 方式二：无 Mac 时通过 GitHub Actions 云端自动打包 `.ipa`

仓库已内置 [build-mobile-ios.yml](../../.github/workflows/build-mobile-ios.yml)：

1. 将代码推送到 GitHub 仓库。
2. 在 GitHub 仓库进入 **Actions → Build Mobile iOS (Unsigned IPA) → Run workflow**。
3. 构建完成后下载 Artifact 中的 `AGY-Remote-unsigned.ipa`。
4. 在 Windows 上使用 **AltStore / Sideloadly / 爱思助手** 等工具使用个人 Apple ID 签名并安装到 iPhone。
