/*---------------------------------------------------------------------------------------------
 *  Copyright (c) haihe8177. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { normalizeSiteCode } from './site';

/**
 * Returns the sub-site recorded in the PAGE_INFO block, or `undefined` when the
 * block is absent or has no valid `site` field.
 *
 * Kept pure and independent from `vscode` so it can be used by both the status
 * bar/context watcher and standalone tests.
 */
export function extractPageInfoSite(text: string): string | undefined {
    const info = /(?<=<%--\s*\[PAGE_INFO\])[\s\S]*?(?=\[END_PAGE_INFO\]\s*--%>)/.exec(text)?.[0];
    if (info === undefined) {
        return undefined;
    }
    const rawSite = /(?<=[sS]ite\s*=\s*#).*?(?=#)/.exec(info)?.[0]?.trim();
    if (!rawSite) {
        return undefined;
    }
    return normalizeSiteCode(rawSite);
}
