# AGY Remote · iOS 原生端构建与 TestFlight 发布指南

`apps/mobile` 基于 Capacitor 6 与 Android 端 100% 共享 React 19 / 晨雾瓷白 UI / 状态管理与全部协议逻辑，并在 `apps/mobile/ios/App/App/` 下实现了与 Android 对等的 Swift 原生插件：

- `AgyNativePlugin.swift`：免 CORS `nativeFetch`（`URLSession`）、原生 SSE 流（`URLSessionDataDelegate`）、本地审批通知（`UNUserNotificationCenter`）、Taptic Engine 震动（`UIImpactFeedbackGenerator`）以及 **AVFoundation 原生二维码扫描器**。
- `AgyViewController.swift`：继承 `CAPBridgeViewController`，注册 `AgyNativePlugin`，设置晨雾瓷白 `#F6F7F9` 顶底背景与深色状态栏文字。
- `Info.plist`：已配置 `NSLocalNetworkUsageDescription`（局域网访问权限）、`NSCameraUsageDescription`（扫码权限）、`NSAppTransportSecurity`（允许局域网 HTTP）、`ITSAppUsesNonExemptEncryption = false`（TestFlight 免人工出口合规审核）与 `agy://` 深链 Scheme。

---

## 方式一：GitHub Actions 自动签名并发布 TestFlight（推荐）

工作流 [build-mobile.yml](../../.github/workflows/build-mobile.yml) 支持 **3 种签名模式**（默认 `ios_signing=auto` 自动探测）：

| 模式                               | 所需条件                                                                 | 产物与能力                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| **自动云端签名（推荐，无需 Mac）** | `APPLE_TEAM_ID` + App Store Connect API Key（`.p8`）                     | Xcode Cloud Signing 自动拉取分布证书与描述文件，导出 `AGY-Remote-ios-signed.ipa` 并上传 TestFlight |
| **手动证书签名**                   | `.p12` 分布证书 + `.mobileprovision` 描述文件（+ `.p8` 上传 TestFlight） | 自动解析 Profile 中的 Team ID、Profile 名称与 Bundle ID 离线签名并上传 TestFlight                  |
| **无签名回退**                     | 未配置 Apple Secrets 或选 `ios_signing=unsigned`                         | 输出 `AGY-Remote-ios-unsigned.ipa`（供 AltStore / Sideloadly / TrollStore 安装）                   |

### 第 1 步：在 Apple Developer / App Store Connect 准备 3 项信息

前提：拥有有效的 Apple Developer Program 会员账号（$99/年），并在 [App Store Connect](https://appstoreconnect.apple.com/) 创建好对应 Bundle ID 的 App 记录（默认 `com.agydesktop.mobile`，也可通过 `IOS_BUNDLE_ID` 自定义）。

1. **获取 Team ID（10 位字母数字）**：登录 [Apple Developer Membership](https://developer.apple.com/account#MembershipDetailsCard) 复制 `Team ID`。
2. **创建 App Store Connect API Key（`.p8`）**：
   - 打开 App Store Connect → **Users and Access（用户和访问）→ Integrations（集成）→ App Store Connect API → Team Keys**。
   - 点击 **+** 新建密钥，角色选择 **App Manager（App 管理）**（若使用自动云端签名请选 **Admin（管理）** 以便自动管理证书与描述文件）。
   - 记录页面顶部的 **Issuer ID**、新建密钥的 **Key ID**，并下载 `AuthKey_<KEY_ID>.p8` 文件（仅可下载一次）。

### 第 2 步：一键写入 GitHub Secrets

仓库提供零依赖脚本 [configure-ios-testflight.mjs](./scripts/configure-ios-testflight.mjs)，会自动校验 `.p8` / `.p12` 格式、Base64 编码并通过 `gh secret set` 安全写入仓库 Secrets（不在终端输出私钥明文）：

```bash
# 推荐：云端自动签名模式（无需 Mac，无需手动导 .p12）
node apps/mobile/scripts/configure-ios-testflight.mjs \
  --team-id YOUR_TEAM_ID \
  --issuer-id YOUR_ISSUER_UUID \
  --p8 /path/to/AuthKey_XXXXXXXXXX.p8 \
  --bundle-id com.yourorg.agyremote
```

如果你已有导出的 `.p12` 分布证书与 App Store `.mobileprovision` 描述文件，也可以使用手动证书模式：

```bash
node apps/mobile/scripts/configure-ios-testflight.mjs \
  --p12 /path/to/AppleDistribution.p12 \
  --p12-password "YOUR_P12_PASSWORD" \
  --profile /path/to/AGY_Remote_AppStore.mobileprovision \
  --issuer-id YOUR_ISSUER_UUID \
  --p8 /path/to/AuthKey_XXXXXXXXXX.p8
```

> 可先追加 `--dry-run` 预检文件与待上传的 Secret 名称；所有支持的 GitHub Secrets 清单如下：
> - `APP_STORE_CONNECT_API_KEY_ID`：API Key ID
> - `APP_STORE_CONNECT_API_ISSUER_ID`：API Issuer ID（UUID）
> - `APP_STORE_CONNECT_API_KEY_BASE64`：`.p8` 文件 Base64 内容
> - `APPLE_TEAM_ID`：10 位 Apple Developer Team ID（自动云端签名必填）
> - `IOS_BUNDLE_ID`：可选，覆盖默认 Bundle ID `com.agydesktop.mobile`
> - `IOS_BUILD_CERTIFICATE_BASE64` / `IOS_P12_PASSWORD` / `IOS_PROVISION_PROFILE_BASE64`：可选，用于手动证书签名

### 第 3 步：触发打包并上传 TestFlight

- **手动触发（网页或命令行）**：

  ```bash
  gh workflow run build-mobile.yml --ref master \
    -f platform=ios \
    -f ios_signing=signed \
    -f upload_testflight=true
  ```
- **打标签自动发版（同时发布 GitHub Release + 上传 TestFlight）**：

  ```bash
  git tag mobile-v0.1.0 && git push origin mobile-v0.1.0
  ```

  - `CFBundleShortVersionString` 自动取自 `mobile-vX.Y.Z` 标签（手动触发时取自 `apps/mobile/package.json` 的 `version`）。
  - `CFBundleVersion`（Build Number）自动递增使用 `github.run_number`（也可在手动触发时通过 `ios_build_number` 覆盖）。
  - 上传完成后约 5–10 分钟，App Store Connect 处理完毕即可在 iPhone 的 **TestFlight** App 中直接安装体验。

---

## 方式二：无 Apple 开发者账号（无签名 IPA 自签安装）

尚未配置 Apple Secrets 时，直接运行工作流（`ios_signing=auto` 或 `unsigned`）：

1. 在 GitHub 仓库进入 **Actions → Build Mobile Apps (Android & iOS) → Run workflow**。
2. 构建完成后下载：
   - Android：`AGY-Remote-android.apk`（直接安装到安卓手机 / 模拟器）
   - iOS：`AGY-Remote-ios-unsigned.ipa`（在 Windows 上配合 **AltStore / Sideloadly / 爱思助手** 使用免费个人 Apple ID 签名安装到 iPhone）。

---

## 方式三：在 macOS + Xcode 上本地真机运行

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
