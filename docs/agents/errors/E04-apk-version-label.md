# E4 · APK 版本号停在旧值

**症状**

- `src-tauri/tauri.conf.json` 已是 `4.1.6`；
- APK 内嵌的 `tauri.conf.json` 也是 4.1.6（新前端、新配置）；
- 但 `aapt2 dump badging` 显示 `versionName='4.1.5'`、`versionCode='4001005'`。

**根因**

`versionName` / `versionCode` 不来自 `tauri.conf.json`，而来自生成文件：

```
src-tauri/gen/android/app/tauri.properties
```

该文件**只由 `tauri android build` 重写**。用 Android Studio 或直接 `gradlew assembleRelease` 时，Gradle 只读不写，版本标签就停留在上一次 CLI 构建的值。

**正解**

| 做法 | 命令 |
|---|---|
| 推荐 | `npx tauri android build --apk --target aarch64`（环境变量见 §3.2） |
| 赶时间 | 改 `tauri.properties` 两行 → `cd src-tauri\gen\android` → `.\gradlew assembleRelease` |

`tauri.properties` 期望内容：

```properties
tauri.android.versionCode=4001006
tauri.android.versionName=4.1.6
```

**判据**

```powershell
Get-Content src-tauri\gen\android\app\tauri.properties
& "<SDK>\build-tools\<ver>\aapt2.exe" dump badging <apk> | Select-String "package:|native-code"
# 期望 versionName='4.1.6'、versionCode='4001006'、native-code: 'arm64-v8a'
```

**教训**：判断产物版本要读**包内证据**，文件名与口头描述都不算数（§5.3）。
