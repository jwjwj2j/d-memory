# E3 · PowerShell 5.1 把中文脚本按 GBK 解码

**症状**（原文）：

```
Unexpected token ... The string is missing the terminator: ".
位于 ...ps1:12 字符: ...
```

脚本本身在编辑器里看起来完全正常，PowerShell 却报引号未闭合。

**根因**

Windows PowerShell 5.1 读取**无 BOM 的 UTF-8 `.ps1`** 时按系统 ANSI（简中为 GBK/936）解码。中文三字节序列被拆成乱码，其中某些字节恰好构成引号或反引号，导致后续整段解析错位。

**正解**

1. 自动化脚本一律**纯 ASCII**（提示信息用英文，或写入变量后由 `Out-File -Encoding utf8` 输出）；
2. 必须在脚本里写中文时，保存为 **UTF-8 with BOM**；
3. 给用户的命令块可以含中文，但不要把它原样存成 `.ps1`。

**判据**

- `powershell -NoProfile -File <script>` 不再报语法错误；
- 脚本输出的中文经由文件写出后内容完整。

**变体**：`pwsh` 7.x 默认 UTF-8，无此问题——但本机默认 shell 是 5.1，不能假设用户会用 7.x。

**关联**：§7 环境事实、§3.4 重试脚本。
