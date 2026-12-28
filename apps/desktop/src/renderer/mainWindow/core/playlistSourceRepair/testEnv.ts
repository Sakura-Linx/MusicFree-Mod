/**
 * 单测环境：在加载依赖 window/localStorage 的渲染层模块前补齐全局对象。
 * 通过 map 暴露存储内容，测试里可以直接断言或注入数据。
 */
export const testStorage = new Map<string, string>();

const g = globalThis as unknown as Record<string, unknown>;
g.window = g.window ?? {};
(globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: (key: string) => (testStorage.has(key) ? testStorage.get(key)! : null),
    setItem: (key: string, value: string) => {
        testStorage.set(key, value);
    },
    removeItem: (key: string) => {
        testStorage.delete(key);
    },
};
