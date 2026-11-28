/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import {
    DEFAULT_BWIKI_HOST,
    DEFAULT_BWIKI_PROTOCOL,
    DEFAULT_BWIKI_SITE,
    BWikiSiteLocation,
    buildSiteUrls,
    normalizeSiteCode,
    resolveSiteLocation,
} from './site';

export const BWIKI_CONFIG_NAMESPACE = 'bwiki';

export type AutoLoginMode = 'Always' | 'Never' | 'Ask me';

export function getBWikiConfiguration(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration(BWIKI_CONFIG_NAMESPACE);
}

/** The effective sub-site code, normalized and with a safe fallback. */
export function getConfiguredSite(): string {
    const raw = getBWikiConfiguration().get<string>('site');
    return normalizeSiteCode(raw) ?? DEFAULT_BWIKI_SITE;
}

export function getCurrentSiteLocation(): BWikiSiteLocation {
    const configuration = getBWikiConfiguration();
    const site = configuration.get<string>('site');
    const host = configuration.get<string>('host');
    const protocol = configuration.get<string>('transferProtocol');
    try {
        return resolveSiteLocation({ site, host, protocol });
    } catch {
        // A malformed hand-edited setting must not break the status bar or the
        // language server bridge; fall back to the farm defaults.
        return resolveSiteLocation({ site });
    }
}

export function getLocationForSite(site: string): BWikiSiteLocation {
    const configuration = getBWikiConfiguration();
    const normalized = normalizeSiteCode(site);
    const host = configuration.get<string>('host') ?? DEFAULT_BWIKI_HOST;
    const protocol = configuration.get<string>('transferProtocol') ?? DEFAULT_BWIKI_PROTOCOL;
    try {
        return resolveSiteLocation({ site: normalized ?? site, host, protocol });
    } catch {
        return resolveSiteLocation({ site: normalized ?? site });
    }
}

export function getCurrentArticleBase(): string {
    return buildSiteUrls(getCurrentSiteLocation()).articleBase;
}

export function getRequestIntervalMs(): number {
    const value = getBWikiConfiguration().get<number>('requestIntervalMs');
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return 1000;
    }
    return Math.min(10000, Math.max(250, Math.round(value)));
}

export function getKeepAliveSettings(): { enabled: boolean; intervalMinutes: number } {
    const configuration = getBWikiConfiguration();
    const enabled = configuration.get<boolean>('keepAlive.enabled') ?? true;
    const raw = configuration.get<number>('keepAlive.intervalMinutes');
    const intervalMinutes = typeof raw === 'number' && Number.isFinite(raw)
        ? Math.min(1440, Math.max(1, Math.round(raw)))
        : 10;
    return { enabled, intervalMinutes };
}

export function getAutoLoginMode(): AutoLoginMode {
    const value = getBWikiConfiguration().get<string>('autoLogin');
    switch (value) {
        case 'Always':
        case 'Never':
        case 'Ask me':
            return value;
        default:
            return 'Ask me';
    }
}

export function isWikiParserEnabled(): boolean {
    return getBWikiConfiguration().get<boolean>('wikiparser.enable') ?? false;
}

export function shouldSyncWikiParserArticlePath(): boolean {
    return getBWikiConfiguration().get<boolean>('wikiparser.syncArticlePath') ?? true;
}

export interface PreviewOptions {
    getCss: boolean;
    enableJavascript: boolean;
    previewCssStyle: string;
}

/**
 * Reads a preview setting from `bwiki.*`, falling back to the original
 * `wikitext.*` value when the BWiki-specific setting has not been configured.
 *
 * Both extensions use the same setting names. Without this fallback, a user
 * who had CSS or JavaScript enabled in the original extension would silently
 * lose that configuration in the BWiki fork, producing an unstyled preview.
 */
function getPreviewSetting<T>(key: string): T | undefined {
    const current = getBWikiConfiguration();
    const inspected = current.inspect<T>(key);
    const configured = inspected !== undefined
        && (inspected.globalValue !== undefined
            || inspected.workspaceValue !== undefined
            || inspected.workspaceFolderValue !== undefined);
    if (configured) {
        return current.get<T>(key);
    }

    const original = vscode.workspace.getConfiguration('wikitext').inspect<T>(key);
    if (original !== undefined) {
        const inherited = original.workspaceFolderValue ?? original.workspaceValue ?? original.globalValue;
        if (inherited !== undefined) {
            return inherited;
        }
    }
    return current.get<T>(key);
}

export function getPreviewOptions(): PreviewOptions {
    return {
        getCss: getPreviewSetting<boolean>('getCss') ?? false,
        enableJavascript: getPreviewSetting<boolean>('enableJavascript') ?? false,
        previewCssStyle: getPreviewSetting<string>('previewCssStyle') ?? '',
    };
}

/**
 * Persists the sub-site. A workspace value wins over the global value in VS
 * Code, so the workspace is updated as well when it already overrides the
 * setting; otherwise the switch would appear to do nothing.
 */
export async function persistSite(site: string): Promise<void> {
    const configuration = getBWikiConfiguration();
    await configuration.update('site', site, vscode.ConfigurationTarget.Global);
    if (getConfiguredSite() !== normalizeSiteCode(site)) {
        if (vscode.workspace.workspaceFolders !== undefined && vscode.workspace.workspaceFolders.length > 0) {
            await configuration.update('site', site, vscode.ConfigurationTarget.Workspace);
        }
    }
}
