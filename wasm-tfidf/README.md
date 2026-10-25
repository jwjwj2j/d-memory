# Rust/WASM TF-IDF

把关键词 TF-IDF 的核心公式下沉为 Rust/WASM 的示例 crate，不依赖
wasm-bindgen，因此只需要一个 `.wasm` 文件，不需要 JS glue。

公式与 `src/web/keywords.ts` 一致：

```text
TF  = min(term_count, 3) / document_terms
IDF = ln((document_count + 1) / (document_frequency + 1)) + 1
score = TF * IDF * 100
```

## 构建

```powershell
rustup target add wasm32-unknown-unknown
cargo build --manifest-path wasm-tfidf/Cargo.toml --target wasm32-unknown-unknown --release
```

产物：

```text
wasm-tfidf/target/wasm32-unknown-unknown/release/deepseek_tfidf_wasm.wasm
```

复制到 `dist-web/deepseek_tfidf_wasm.wasm` 后，可用 `src/web/tfidf-wasm.ts`：

```ts
import { loadTfidfWasm } from "./tfidf-wasm";

const wasm = await loadTfidfWasm("./deepseek_tfidf_wasm.wasm");
const score = wasm?.score(termCount, documentTerms, documentFrequency, documentCount);
```

## 为什么默认不启用

- `file://` 单文件模式不能 fetch 同目录 `.wasm`，会被浏览器安全策略拦截；
- Tauri 的 asset 协议可以加载本地 wasm，但当前桌面安装包尚未编译验证；
- 因此 `keywords.ts` 继续使用纯 TypeScript 实现，WASM 作为可选加速层，
  加载失败时自动回退，不阻塞网页版使用。
