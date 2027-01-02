import {
    BUILTIN_SOURCE_ALIASES,
    mergeSourceAliases,
    normalizeAliasToken,
    type SourceAliasTable,
} from '@musicfree-mod/core';
import { syncKV } from '@renderer/common/kvStore';

/** 有效别名表：合并内置表后去掉空数组组（空组表示删除该组） */
export function stripEmptyAliasGroups(table: SourceAliasTable): SourceAliasTable {
    const result: SourceAliasTable = {};
    for (const [group, aliases] of Object.entries(table)) {
        if (aliases.length > 0) {
            result[group] = [...aliases];
        }
    }
    return result;
}

/** 读取存储后合并内置别名表，并过滤空组，供展示、筛选、推荐共用 */
export function getEffectiveSourceAliasTable(stored: unknown): SourceAliasTable {
    return stripEmptyAliasGroups(mergeSourceAliases(stored));
}

/**
 * 由编辑后的有效别名表生成要写入存储的覆盖表：
 * - 保留的组写入其别名
 * - 不存在的内置组写 []，避免重新加载时恢复内置别名
 * - 不存在的自定义组不写入，相当于从存储移除 key
 */
export function buildStoredSourceAliasTable(table: SourceAliasTable): SourceAliasTable {
    const normalized: SourceAliasTable = {};
    for (const [rawGroup, rawAliases] of Object.entries(table)) {
        const group = normalizeAliasToken(rawGroup);
        if (!group) continue;
        const seen = new Set<string>();
        const aliases: string[] = [];
        for (const rawAlias of rawAliases) {
            const alias = normalizeAliasToken(rawAlias);
            if (!alias || seen.has(alias)) continue;
            seen.add(alias);
            aliases.push(alias);
        }
        if (aliases.length === 0) continue;
        normalized[group] = aliases;
    }

    const stored: SourceAliasTable = {};
    for (const [group, aliases] of Object.entries(normalized)) {
        stored[group] = aliases;
    }
    for (const builtinGroup of Object.keys(BUILTIN_SOURCE_ALIASES)) {
        if (!(builtinGroup in normalized)) {
            stored[builtinGroup] = [];
        }
    }
    return stored;
}

/** 读取当前生效的平台别名表 */
export function loadEffectiveSourceAliasTable(): SourceAliasTable {
    return getEffectiveSourceAliasTable(syncKV.get('sourceAlias.table'));
}

/** 保存编辑后的有效别名表，返回重新合并过滤后的生效表 */
export function saveEffectiveSourceAliasTable(table: SourceAliasTable): SourceAliasTable {
    const stored = buildStoredSourceAliasTable(table);
    syncKV.set('sourceAlias.table', stored);
    return getEffectiveSourceAliasTable(stored);
}

/** 清空存储 key，恢复内置别名表 */
export function resetSourceAliasTable(): SourceAliasTable {
    syncKV.remove('sourceAlias.table');
    return getEffectiveSourceAliasTable(null);
}
