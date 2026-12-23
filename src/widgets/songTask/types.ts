import type {
    DetectPlaylistResult,
    PluginTestResult,
} from '@/core/mediaHealth';
import type { SourceRepairResult } from '@/core/sourceRepair';

export type SongTaskKind = 'repair' | 'detect' | 'pluginTest';

export interface RepairTaskRequest {
    readonly kind: 'repair';
    readonly playlistId: string;
    readonly preferredPlatforms: readonly string[];
}

export interface DetectTaskRequest {
    readonly kind: 'detect';
    readonly playlistId: string;
}

export interface PluginTestTaskRequest {
    readonly kind: 'pluginTest';
}

export type SongTaskRequest =
    | RepairTaskRequest
    | DetectTaskRequest
    | PluginTestTaskRequest;

export interface RunningSongTask {
    readonly id: number;
    readonly kind: SongTaskKind;
    readonly playlistId?: string;
}

export interface SongTaskProgress {
    readonly processed: number;
    readonly total: number | null;
}

export type SongTaskResult =
    | {
          readonly id: number;
          readonly kind: 'repair';
          readonly playlistId: string;
          readonly result: SourceRepairResult;
      }
    | {
          readonly id: number;
          readonly kind: 'detect';
          readonly playlistId: string;
          readonly result: DetectPlaylistResult;
      }
    | {
          readonly id: number;
          readonly kind: 'pluginTest';
          readonly result: PluginTestResult;
      };
