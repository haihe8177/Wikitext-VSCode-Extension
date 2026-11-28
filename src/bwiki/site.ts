/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Everything in this file is intentionally free of the `vscode` module so that
 * it can also be exercised by the standalone smoke test in `scripts/`.
 */

export const DEFAULT_BWIKI_HOST = 'wiki.biligame.com';
export const DEFAULT_BWIKI_PROTOCOL = 'https://';
export const DEFAULT_BWIKI_SITE = 'tools';

/** A site code is one path segment on the BWiki farm, e.g. `arknights`. */
const SITE_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Path segments that belong to MediaWiki itself rather than to a sub-site. */
const RESERVED_SITE_CODES = new Set([
    'api.php',
    'index.php',
    'load.php',
    'rest.php',
    'wiki',
]);

export interface BWikiSiteLocation {
    /** Sub-site code, e.g. `arknights`. */
    site: string;
    /** Farm host, normally `wiki.biligame.com`. */
    host: string;
    /** Transfer protocol including `//`, e.g. `https://`. */
    protocol: string;
}

export interface BWikiSiteUrls {
    apiUrl: string;
    articleBase: string;
}

export class BWikiSiteError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = 'BWikiSiteError';
    }
}

/**
 * Normalizes user input into a BWiki sub-site code.
 *
 * Accepted forms include `arknights`, `/arknights/`,
 * `https://wiki.biligame.com/arknights/` and
 * `wiki.biligame.com/arknights/wiki/Main_Page`.
 */
export function normalizeSiteCode(input: string | undefined): string | undefined {
    if (input === undefined) {
        return undefined;
    }
    let value = input.trim();
    if (!value) {
        return undefined;
    }
    value = value.replace(/[?#].*$/, '');
    let hadScheme = false;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
        hadScheme = true;
        try {
            value = new URL(value).pathname;
        } catch {
            return undefined;
        }
    } else if (value.startsWith('//')) {
        hadScheme = true;
        try {
            value = new URL(`https:${value}`).pathname;
        } catch {
            return undefined;
        }
    }
    let segments = value.split('/').filter((segment: string): boolean => segment.length > 0);
    if (segments.length === 0) {
        return undefined;
    }
    // `wiki.biligame.com/arknights` without a scheme.
    if (!hadScheme && segments.length > 1 && segments[0]?.includes('.')) {
        segments = segments.slice(1);
    }
    const first = segments[0];
    if (first === undefined) {
        return undefined;
    }
    let code: string;
    try {
        code = decodeURIComponent(first).toLowerCase();
    } catch {
        return undefined;
    }
    if (!SITE_CODE_PATTERN.test(code) || RESERVED_SITE_CODES.has(code)) {
        return undefined;
    }
    return code;
}

/** @throws {BWikiSiteError} when the supplied values cannot form a safe URL. */
export function resolveSiteLocation(options: {
    site?: string | undefined;
    host?: string | undefined;
    protocol?: string | undefined;
}): BWikiSiteLocation {
    const site = normalizeSiteCode(options.site) ?? DEFAULT_BWIKI_SITE;
    const host = (options.host ?? DEFAULT_BWIKI_HOST).trim().replace(/^\/+|\/+$/g, '') || DEFAULT_BWIKI_HOST;
    if (!/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(host)) {
        throw new BWikiSiteError(`非法的 BWiki 域名：${host}`);
    }
    const protocol = (options.protocol ?? DEFAULT_BWIKI_PROTOCOL).trim().toLowerCase().startsWith('http://')
        ? 'http://'
        : 'https://';
    return { site, host, protocol };
}

export function buildSiteUrls(location: BWikiSiteLocation): BWikiSiteUrls {
    const origin = `${location.protocol}${location.host}`;
    const articleBase = `${origin}/${encodeURIComponent(location.site)}/`;
    return {
        apiUrl: `${articleBase}api.php`,
        articleBase,
    };
}

/** Builds a browser URL for a page title on the given sub-site. */
export function buildPageUrl(location: BWikiSiteLocation, title: string): string {
    const encodedTitle = encodeURI(title.replace(/ /g, '_')).replace(/#/g, '%23');
    return buildSiteUrls(location).articleBase + encodedTitle;
}

/**
 * Extracts a `SESSDATA` cookie value from arbitrary pasted text.
 *
 * Accepts a bare value, `SESSDATA=...`, or a whole `Cookie:` header. The value
 * is deliberately not URL-decoded: browsers send it exactly as stored.
 */
export function extractSessdata(input: string | undefined): string | undefined {
    if (input === undefined) {
        return undefined;
    }
    const trimmed = input.trim();
    if (!trimmed) {
        return undefined;
    }
    const match = /(?:^|[;\s])SESSDATA=([^;\s]+)/i.exec(trimmed);
    let value = match?.[1] ?? (/^SESSDATA=/i.test(trimmed) ? trimmed.replace(/^SESSDATA=/i, '') : trimmed);
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1);
    }
    if (!value || /[;\s]/.test(value)) {
        return undefined;
    }
    return value;
}

/** True when two site codes refer to the same sub-site. */
export function isSameSite(left: string, right: string): boolean {
    return normalizeSiteCode(left) === normalizeSiteCode(right);
}

/**
 * Infers a BWiki sub-site from the parameters typically supplied by browser
 * gadgets or scripts (`SiteHost`, `APIPath`, `ArticlePath`, `PageURL`).
 *
 * The explicit `Site` parameter is intentionally not handled here; callers
 * should validate it first so that a typo produces an error instead of
 * silently falling back to another parameter.
 */
export function inferSiteFromUri(parameters: Record<string, string>): string | undefined {
    const pageUrl = parameters['PageURL'] ?? parameters['PageUrl'] ?? parameters['URL'];
    if (pageUrl !== undefined && pageUrl.length > 0) {
        if (!/wiki\.biligame\.com/i.test(pageUrl)) {
            return undefined;
        }
        const fromUrl = normalizeSiteCode(pageUrl);
        if (fromUrl !== undefined) {
            return fromUrl;
        }
    }

    const siteHost = parameters['SiteHost'] ?? parameters['Host'];
    if (siteHost !== undefined && siteHost.length > 0) {
        if (!/wiki\.biligame\.com/i.test(siteHost)) {
            return undefined;
        }
        const fromHost = normalizeSiteCode(siteHost);
        if (fromHost !== undefined) {
            return fromHost;
        }
    }

    const apiPath = parameters['APIPath'] ?? parameters['ApiPath'];
    if (apiPath !== undefined) {
        const match = /^\/([^/]+)\/api\.php(?:[?#]|$)/i.exec(apiPath);
        if (match?.[1] !== undefined) {
            const fromApiPath = normalizeSiteCode(match[1]);
            if (fromApiPath !== undefined) {
                return fromApiPath;
            }
        }
    }

    const articlePath = parameters['ArticlePath'];
    if (articlePath !== undefined) {
        const segment = articlePath.split('/').filter((part: string): boolean => part.length > 0)[0];
        if (segment !== undefined) {
            const fromArticlePath = normalizeSiteCode(segment);
            if (fromArticlePath !== undefined) {
                return fromArticlePath;
            }
        }
    }

    return undefined;
}
