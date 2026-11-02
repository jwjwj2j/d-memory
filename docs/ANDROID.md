# Android（Tauri 2）构建与扫码同步

## 1. 环境准备

```bash
# Node / Rust / Tauri CLI
npm install
cargo install tauri-cli --version "^2" --locked

# Android SDK / NDK 环境变量（Windows 示例）
setx ANDROID_HOME "E:\Sdk"
setx NDK_HOME "E:\Sdk\ndk\26.2.11394342"
setx JAVA_HOME "E:\jdk21"

# 安装 Android 编译目标（4 个 ABI 都建议装）
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

Tauri 2 要求 JDK 17+；Android Studio 的 SDK Manager 需要安装：
`Android SDK Platform 34+`、`Android SDK Build-Tools`、`NDK (Side by side)`、`Android SDK Command-line Tools`。

## 2. 初始化 Android 工程

```bash
npm run android:init
```

首次会生成 `src-tauri/gen/android/`。如果提示 `tauri android init` 需要包名，保持
`identifier = com.deepseek.organizer`。之后：

```bash
npm run android:dev    # 连真机/模拟器调试
npm run android:build  # 生成 APK/AAB
npm run android:build -- --debug --target aarch64 --split-per-abi  # arm64 debug APK（约 207MB）
```

> 本仓库已生成并提交 `src-tauri/gen/android/`（含 `AndroidManifest.xml`、Gradle wrapper 与
> `tauri.properties`）。只有更换包名/重新初始化时才需要执行 `npm run android:init`；日常构建直接
> 运行 `npm run android:build -- --debug`。

## 3. 权限配置

Android 权限由 `src-tauri/capabilities/mobile.json` 与插件自动合并：

```json
{
  "identifier": "mobile",
  "platforms": ["android", "iOS"],
  "windows": ["main"],
  "permissions": [
    "barcode-scanner:default",
    "barcode-scanner:allow-scan",
    "barcode-scanner:allow-cancel",
    "http:default",
    "fs:default",
    "fs:allow-appdata-read-recursive",
    "fs:allow-appdata-write-recursive",
    "fs:allow-read-text-file",
    "fs:allow-write-text-file",
    "fs:allow-exists"
  ]
}
```

`barcode-scanner` 插件会在合并清单中加入相机权限；如果手动机型需要，可在
`src-tauri/gen/android/app/src/main/AndroidManifest.xml` 内补：

```xml
<uses-permission android:name="android.permission.CAMERA" />
<uses-feature android:name="android.hardware.camera" android:required="false" />
<uses-permission android:name="android.permission.INTERNET" />
```

文件读写只使用 App 私有沙盒（`BaseDirectory.AppData`），不需要存储权限。

HTTP 插件的 LAN 地址在 `mobile.json` 的 `http:default` scope 中放行
`http://*:*`。若生产环境要收紧，可改成只允许局域网网段；Android 的
Android release 已设置 `android:usesCleartextTraffic="false"` 并使用
`res/xml/network_security_config.xml` 全局禁用明文。局域网同步通过
`@tauri-apps/plugin-http` 的 Rust 传输完成，不经过 WebView/Java 的
`NetworkSecurityPolicy`；若将来改为 WebView 直连，必须为具体局域网
域名/IP 在 network security config 中显式放行。

## 4. 扫码同步流程

1. 电脑端点「手机同步」，Rust 在 `0.0.0.0:8081`（占用则 8082…8091）启动临时服务，
   生成 16 字节随机 token（32 位十六进制）与二维码：
   `http://<电脑局域网 IP>:8081/api/sync/export?token=<32-hex>`。
2. 手机端点「扫码同步」，`@tauri-apps/plugin-barcode-scanner` 打开原生全屏扫码页（`windowed: false`）。
3. `src/web/mobile-sync.ts` 用 `@tauri-apps/plugin-http` 下载，兼容 gzip，
   写入 `BaseDirectory.AppData/data.json`。
4. `src-tauri/src/lib.rs` 的 `save_sync_json` / `load_sync_json` 也提供同一文件的
   Rust 侧原子读写（临时文件 + fsync + rename），可作为插件 fs 的替代方案。
5. 前端启动时读取 `data.json`，JSON 解析放到 Blob Worker，图表/索引安装放到
   `requestIdleCallback`（无则 setTimeout）。

## 4.1 本地备份

设置 → 数据安全中的“每日自动备份”在 Android 上不使用系统文件夹选择器，
固定写入应用专属目录 `auto-backups`（`<Documents/AIMemory>/auto-backups`），
启动时每日生成 `backup_YYYY-MM-DD.zip` 并保留最近 7 份。

## 5. 移动端 UI

媒体查询断点：`@media (max-width: 768px)`。

- 底部固定 3 Tab：对话 / 洞察 / 设置；所有可点击控件至少 44×44。
- 洞察：顶部搜索框 + 横向平台 Pills，下面单列紧凑的词云/热力图/总览；右下角扫码 FAB。
- 对话：极简行式列表（标题、摘要、日期、消息数），无卡片气泡。
- 阅读：隐藏底栏，顶部半透明毛玻璃返回/标题/字号/更多；小说流排版，用户提问浅灰底 + 左蓝线加粗，
  AI 正文无气泡；代码块横向滚动；底部回顶。
- 设置：全屏设置页，关闭后回到底部 Tab；抽屉/列表/阅读均用 `translateX` 滑入。
- 桌面折叠胶囊、大纲、悬浮 hover 在手机端隐藏；触控使用 `:active` 反馈。
- 返回逻辑：阅读 → 对话 → 洞察；Android 系统返回键绑定同一路径。

> v4.1.0-ui（2026-11-02）：本节的「书架」Tab 已删除，IA 统一为「对话 / 洞察 / 设置」；移动端结构以 `IMPLEMENTATION.md` WP8 为准。

## 6. 已知限制

- 当前 Windows 构建机使用 MSVC 工具链，Windows 安装包已实际产出；Android debug APK 已在本机
  用 `npm run android:build -- --debug --target aarch64 --split-per-abi` 构建（约 207MB）并安装到真机验证。
- 40MB JSON 的 `readTextFile` 仍会经过一次 Tauri IPC；解析已移出主线程，但在
  极低端 Android 设备上首屏仍可能等待 1–2 秒。
- 扫码同步要求电脑与手机在同一 Wi-Fi，Windows 防火墙需允许 8081-8091 私有网络。

## USB 真机调试（Windows）

1. 手机安装厂商 USB 驱动；数据线连接电脑。
2. 手机「设置 → 关于手机 → 版本号」连按 7 次开启开发者选项；在「开发者选项」打开 **USB 调试**。
3. 终端检查设备：

```bash
adb devices
# 应看到：<serial>  device
```

4. 启动热更新调试（Tauri 会把前端 dev server 注入 Android WebView）：

```bash
npm run android:dev
# 首次会执行 tauri android init/build；选择已连接设备
```

5. 如只改了 `src/web`，保持 `npm run android:dev` 运行，修改后移动端会自动刷新；修改 Rust/插件后需重新执行。
6. 扫码失败排查：确认已授予相机权限；局域网同步要求手机与电脑同一 WiFi，电脑端端口 8081-8091 未被防火墙拦截。

## Android 权限

`src-tauri/gen/android/app/src/main/AndroidManifest.xml` 已声明：

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-feature android:name="android.hardware.camera" android:required="false" />


扫描前会调用 `checkPermissions()` / `requestPermissions()`；拒绝时弹出「无法扫码同步」对话框，不会静默失败。Android 使用原生全屏扫码页（`windowed: false`），避免 WebView 透明窗口在 MIUI 上被启动页遮挡。


## Release 签名

Android 正式包需要 release keystore：

1. 生成 `release.keystore`（见项目根 README 的 `keytool` 示例），不要提交到仓库。
2. 复制 `src-tauri/gen/android/keystore.properties.example` 为
   `src-tauri/gen/android/keystore.properties`，填写 `storeFile/storePassword/keyAlias/keyPassword`；
   `storeFile` 相对 `src-tauri/gen/android/`。
3. 执行 `npm run android:build -- --target aarch64`，release APK 在
   `src-tauri/gen/android/app/build/outputs/apk/universal/release/`。
4. `app/build.gradle.kts` 仅在 keystore.properties 存在时套用 release signingConfig；开发调试可继续用 debug 包。
