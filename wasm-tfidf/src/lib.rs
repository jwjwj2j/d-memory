//! 关键词 TF-IDF 的 Rust/WASM 下沉示例。
//!
//! 不依赖 wasm-bindgen，导出原始 C ABI 函数，前端用 WebAssembly.instantiate
//! 直接调用，因此不需要额外的 JS glue，也不会加载 .wasm 以外的资源。
//!
//! 构建：
//!   rustup target add wasm32-unknown-unknown
//!   cargo build --manifest-path wasm-tfidf/Cargo.toml --target wasm32-unknown-unknown --release
//! 产物：
//!   wasm-tfidf/target/wasm32-unknown-unknown/release/deepseek_tfidf_wasm.wasm

/// 单篇文档内词频封顶 3 次；TF 用该词次数 / 文档总词数归一化。
/// IDF = ln((N + 1) / (df + 1)) + 1；最终分数 ×100。
#[no_mangle]
pub extern "C" fn tfidf_score(
    term_count: f64,
    document_terms: f64,
    document_frequency: f64,
    document_count: f64,
) -> f64 {
    if document_terms <= 0.0 || document_count <= 0.0 {
        return 0.0;
    }
    let tf = term_count.min(3.0) / document_terms;
    let idf = ((document_count + 1.0) / (document_frequency + 1.0)).ln() + 1.0;
    tf * idf * 100.0
}

/// 供前端做自检：返回本模块 ABI 版本。
#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    1
}

/// 在 wasm 线性内存中分配一块缓冲区，返回指针。
/// 前端用 `Uint32Array(memory.buffer, ptr, len)` 写入；示例为了简单不做释放。
#[no_mangle]
pub extern "C" fn alloc(bytes: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(bytes);
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// 批量计算：counts/document_terms/df 三个数组长度都为 length，返回 f64 数组指针。
///
/// # Safety
/// 三个输入指针必须由 `alloc` 分配且至少 length 个元素可读；返回值由调用方读取，
/// 生命周期到本次 wasm 调用结束，示例不做释放。
#[no_mangle]
pub unsafe extern "C" fn tfidf_score_batch(
    counts: *const u32,
    document_terms: *const u32,
    document_frequency: *const u32,
    length: usize,
    document_count: f64,
) -> *mut f64 {
    let counts = std::slice::from_raw_parts(counts, length);
    let document_terms = std::slice::from_raw_parts(document_terms, length);
    let document_frequency = std::slice::from_raw_parts(document_frequency, length);
    let mut output = Vec::<f64>::with_capacity(length);
    for index in 0..length {
        output.push(tfidf_score(
            counts[index] as f64,
            document_terms[index] as f64,
            document_frequency[index] as f64,
            document_count,
        ));
    }
    let pointer = output.as_mut_ptr();
    std::mem::forget(output);
    pointer
}
