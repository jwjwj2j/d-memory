# AI 记忆中枢 1.13.0 发布物

## Windows

- `AI记忆中枢-1.13.0-windows-x64-setup.exe`：NSIS 安装包。
- `AI记忆中枢-1.13.0-windows-x64-portable.exe`：免安装便携版。

Windows 二进制当前**未做 Authenticode 代码签名**（本机没有正式代码签名证书）。请用
`SHA256SUMS.txt` 校验完整性；正式分发前建议用组织 EV/OV 代码签名证书重新签名。

## Android

- `AI记忆中枢-1.13.0-android-arm64.apk`：arm64-v8a release APK，已使用本地
  release keystore 签名（V2）。安装前请确认与旧 debug 包签名不同，需要先卸载旧包。

release keystore 与 `keystore.properties` 只保留在本机，不进入仓库。Android release
构建命令：

```bash
npm run android:build -- --apk --target aarch64
```

## 校验

```bash
sha256sum -c SHA256SUMS.txt
```

## 本轮移动端/同步修复

- Android 自动备份固定写入应用专属 `auto-backups` 目录（不再调用 Android 不可用的文件夹选择器）；
- 设置中的“清空本地数据”已移除，避免误删与状态不一致；
- 桌面端手机同步弹窗只显示二维码，不再展示含 token 的明文 URL；
- Android 物理返回键按“设置 → 抽屉 → 阅读/列表 → 首页”逐层处理，不再直接退出；
- 扩展不再加密，直接向本机回环服务发送明文 JSON；桌面/app 均可新建分类，书架长按可多分类；
- 阅读页新增目录、进度、星标收藏提示。
