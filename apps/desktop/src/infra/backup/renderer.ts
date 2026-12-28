/**
 * backup — 渲染进程层
 *
 * 无状态，仅封装 preload 暴露的 API 为类型安全的函数。
 */
import type {
    RestoreMode,
    IBackupResult,
    IBackupProgress,
    IBackupExportOptions,
} from '@appTypes/infra/backup';
import { CONTEXT_BRIDGE_KEY } from './common/constant';

interface IMod {
    backupToFile(filePath: string, options?: IBackupExportOptions): Promise<IBackupResult>;
    restoreFromFile(filePath: string, mode: RestoreMode): Promise<IBackupResult>;
    backupToWebDAV(options?: IBackupExportOptions): Promise<IBackupResult>;
    restoreFromWebDAV(mode: RestoreMode): Promise<IBackupResult>;
    testWebDAV(): Promise<IBackupResult>;
    onProgress(cb: (progress: IBackupProgress) => void): () => void;
}

const mod = window[CONTEXT_BRIDGE_KEY as any] as unknown as IMod;

const backup = {
    backupToFile: (filePath: string, options?: IBackupExportOptions) =>
        mod.backupToFile(filePath, options),
    restoreFromFile: mod.restoreFromFile.bind(mod),
    backupToWebDAV: (options?: IBackupExportOptions) => mod.backupToWebDAV(options),
    restoreFromWebDAV: mod.restoreFromWebDAV.bind(mod),
    testWebDAV: mod.testWebDAV.bind(mod),
    onProgress: mod.onProgress.bind(mod),
};

export default backup;
