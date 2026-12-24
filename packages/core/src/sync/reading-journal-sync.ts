import { getDB, getDeviceId } from "../db/database";
import type { ISyncBackend } from "./sync-backend";
import type { SyncFilesOptions } from "./sync-files";
import type { SyncProgress } from "./sync-types";
import { syncReadingJournal } from "./reading-journal";
import { isQaJournalRemoteRoot, isQaJournalScope } from "./reading-journal-policy";

export interface ReadingJournalSyncOptions {
  receiveOnly?: boolean;
  remoteRoot?: string;
  fileSyncOptions?: SyncFilesOptions;
  syncBookFiles?: boolean;
  deviceId?: string;
}

export interface ReadingJournalSyncResult {
  success: boolean;
  changes: number;
  filesUploaded: number;
  filesDownloaded: number;
  filesUploadFailed: number;
  filesDownloadFailed: number;
  error?: string;
}

export async function runReadingJournalSync(
  backend: ISyncBackend,
  scope: string,
  onProgress?: (progress: SyncProgress) => void,
  options: ReadingJournalSyncOptions = {},
): Promise<ReadingJournalSyncResult> {
  const receiveOnly = options.receiveOnly === true;
  const progress = (message: string) => {
    onProgress?.({
      phase: "database",
      operation: receiveOnly ? "download" : "upload",
      completedFiles: 0,
      totalFiles: 0,
      message,
    });
  };
  try {
    if (backend.type !== "webdav") throw new Error("Reading Journal requires a WebDAV backend");
    if (!isQaJournalScope(scope)) throw new Error("QA WebDAV scope required");
    if (!isQaJournalRemoteRoot(options.remoteRoot))
      throw new Error("Reading Journal requires a QA remote root");
    const db = await getDB();
    const deviceId = options.deviceId ?? (await getDeviceId());
    progress("同步阅读记录...");
    const journal = await syncReadingJournal(db, backend, scope, receiveOnly, deviceId);

    let filesUploaded = 0;
    let filesDownloaded = 0;
    let filesUploadFailed = 0;
    let filesDownloadFailed = 0;
    if (options.syncBookFiles !== false) {
      progress("同步书籍和封面文件...");
      const { syncFiles } = await import("./sync-files");
      const defaultFileOptions: SyncFilesOptions = receiveOnly
        ? { downloadRemoteBooks: true, disableUploads: true, disableRemoteDeletes: true }
        : {};
      const files = await syncFiles(backend, onProgress, {
        ...defaultFileOptions,
        ...options.fileSyncOptions,
      });
      filesUploaded = files.filesUploaded;
      filesDownloaded = files.filesDownloaded;
      filesUploadFailed = files.filesUploadFailed;
      filesDownloadFailed = files.filesDownloadFailed;
      if (filesUploadFailed > 0 || filesDownloadFailed > 0) {
        progress("同步完成（部分文件失败）");
        return {
          success: false,
          changes: journal.published,
          filesUploaded,
          filesDownloaded,
          filesUploadFailed,
          filesDownloadFailed,
          error: `文件同步失败：上传 ${filesUploadFailed} 项，下载 ${filesDownloadFailed} 项`,
        };
      }
    }
    progress("同步完成");
    return {
      success: true,
      changes: journal.published,
      filesUploaded,
      filesDownloaded,
      filesUploadFailed,
      filesDownloadFailed,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[ReadingJournalSync] Sync failed:", message);
    return {
      success: false,
      changes: 0,
      filesUploaded: 0,
      filesDownloaded: 0,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
      error: message,
    };
  }
}
