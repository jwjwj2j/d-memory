/**
 * 可选：加载 Rust/WASM 版 TF-IDF。
 *
 * 默认网页版不调用本模块（纯 TypeScript 版本已内联，file:// 单文件可直接用）；
 * 只有 Tauri 或通过本地 HTTP 提供 .wasm 时才启用。加载失败返回 null，由调用方回退。
 */
export interface TfidfWasm {
  score(termCount: number, documentTerms: number, documentFrequency: number, documentCount: number): number;
  scoreBatch(
    counts: Uint32Array,
    documentTerms: Uint32Array,
    documentFrequency: Uint32Array,
    documentCount: number,
  ): Float64Array;
}

interface WasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  tfidf_score: (termCount: number, documentTerms: number, documentFrequency: number, documentCount: number) => number;
  tfidf_score_batch: (
    countsPtr: number,
    documentTermsPtr: number,
    documentFrequencyPtr: number,
    length: number,
    documentCount: number,
  ) => number;
  alloc: (bytes: number) => number;
}

export async function loadTfidfWasm(url: string): Promise<TfidfWasm | null> {
  if (typeof WebAssembly === "undefined") return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const { instance } = await WebAssembly.instantiateStreaming(response, {});
    const exports = instance.exports as WasmExports;
    return {
      score: (termCount, documentTerms, documentFrequency, documentCount) =>
        exports.tfidf_score(termCount, documentTerms, documentFrequency, documentCount),
      scoreBatch: (counts, documentTerms, documentFrequency, documentCount) => {
        const length = counts.length;
        const countsPtr = exports.alloc(length * 4);
        const termsPtr = exports.alloc(length * 4);
        const dfPtr = exports.alloc(length * 4);
        new Uint32Array(exports.memory.buffer, countsPtr, length).set(counts);
        new Uint32Array(exports.memory.buffer, termsPtr, length).set(documentTerms);
        new Uint32Array(exports.memory.buffer, dfPtr, length).set(documentFrequency);
        const resultPtr = exports.tfidf_score_batch(countsPtr, termsPtr, dfPtr, length, documentCount);
        return new Float64Array(exports.memory.buffer, resultPtr, length).slice();
      },
    };
  } catch {
    return null;
  }
}
