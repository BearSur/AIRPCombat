import type { PortraitResolver, PortraitResolveRequest, PortraitResolveResult } from './types.js';

// 外部立绘服务仅作补全。即使适配器忽略取消信号，也有界地等待。
export async function resolveMissingPortrait(target: PortraitResolveResult, request: PortraitResolveRequest,
    resolver?: PortraitResolver, parent?: AbortSignal): Promise<void> {
    if (!resolver || target.portraitKey?.trim() || target.portraitUrl?.trim() || parent?.aborted) return;
    const timeout = new AbortController();
    const signal = parent ? AbortSignal.any([timeout.signal, parent]) : timeout.signal;
    const timer = setTimeout(() => timeout.abort(), 2000);
    let cancel!: () => void;
    const stopped = new Promise<null>(resolve => { cancel = () => resolve(null); });
    signal.addEventListener('abort', cancel, { once: true });
    try {
        const result = await Promise.race([resolver(request, signal), stopped]);
        if (!result || signal.aborted) return;
        const key = result.portraitKey?.trim();
        const url = result.portraitUrl?.trim();
        if (key) target.portraitKey = key;
        if (url) target.portraitUrl = url;
    } catch {
        // 保留已有立绘或沿用无图形态的继承规则。
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}
