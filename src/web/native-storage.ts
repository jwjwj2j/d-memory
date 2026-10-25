import { invoke } from "@tauri-apps/api/core";
import type { WebDataset, WebSource } from "./dataset";

export interface StorageInfo {
  path: string;
  defaultPath: string;
  dataFile: string;
  isDefault: boolean;
}

export interface StoredNativeDataset {
  schemaVersion?: number;
  sources?: WebSource[];
}

export async function getStorageInfo(): Promise<StorageInfo | null> {
  try {
    return await invoke<StorageInfo>("get_storage_info");
  } catch (error) {
    console.warn("读取存储目录失败：", error);
    return null;
  }
}

export async function changeStoragePath(path: string): Promise<StorageInfo | null> {
  return await invoke<StorageInfo>("set_storage_path", { path });
}

export async function readNativeDataset(): Promise<StoredNativeDataset | null> {
  try {
    const raw = await invoke<string | null>("read_data_file");
    if (!raw) return null;
    const value = JSON.parse(raw) as StoredNativeDataset;
    return Array.isArray(value.sources) ? value : null;
  } catch (error) {
    console.warn("读取本地 data.json 失败：", error);
    return null;
  }
}

export async function writeNativeDataset(dataset: WebDataset | null): Promise<boolean> {
  try {
    const body = JSON.stringify({
      schemaVersion: 2,
      sources: dataset?.sources ?? [],
      savedAt: new Date().toISOString(),
    });
    await invoke("write_data_file", { content: body });
    return true;
  } catch (error) {
    console.warn("写入本地 data.json 失败：", error);
    return false;
  }
}

export async function backupToPath(target: string): Promise<string> {
  return await invoke<string>("export_backup", { target });
}

export async function backupDaily(folder: string, date: string): Promise<string | null> {
  return await invoke<string | null>("auto_backup", { folder, date });
}

export async function getOutputDir(): Promise<string | null> {
  try {
    return await invoke<string>("get_output_dir");
  } catch (error) {
    console.warn("读取导出目录失败：", error);
    return null;
  }
}

export async function writeOutputZip(fileName: string, dataBase64: string): Promise<string> {
  return await invoke<string>("write_output_zip", { fileName, dataBase64 });
}
