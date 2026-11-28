/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { inferSiteFromUri, normalizeSiteCode } from './site';

/**
 * VS Code routes `vscode://<authority>/...` to the extension whose id is the
 * authority, so a separately published extension cannot register the original
 * Wikitext authority directly. This module provides a compatibility parser for
 * those old URIs; callers can feed it a URI string forwarded by a wrapper URI
 * or by the `BWiki: 打开旧版 Wikitext URI` command.
 */

export const LEGACY_WIKITEXT_AUTHORITY = 'rowewilsonfrederiskholme.wikitext';

export type LegacyUriAction = 'edit' | 'view' | 'write';

export interface LegacyUriRequest {
    action: LegacyUriAction;
    query: string;
    site?: string;
}

/* eslint-disable @typescript-eslint/naming-convention -- URI paths are literal. */
const ACTIONS: Record<string, LegacyUriAction | undefined> = {
    '/pullpage': 'edit',
    '/readpage': 'edit',
    '/edit': 'edit',
    '/editpage': 'edit',
    '/viewpage': 'view',
    '/write': 'write',
    '/writeline': 'write',
};
/* eslint-enable @typescript-eslint/naming-convention */

function parseQuery(query: string): Record<string, string> {
    const decode = (value: string): string => {
        try {
            return decodeURIComponent(value);
        } catch {
            return value;
        }
    };
    const parameters: Record<string, string> = {};
    for (const item of query.split('&')) {
        const equals = item.indexOf('=');
        if (equals >= 0) {
            parameters[decode(item.substring(0, equals))] = decode(item.substring(equals + 1));
        } else if (item.length > 0) {
            parameters[decode(item)] = '';
        }
    }
    return parameters;
}

function hasBWikiHostEvidence(parameters: Record<string, string>): boolean {
    const candidates = [
        parameters['SiteHost'],
        parameters['Host'],
        parameters['PageURL'],
        parameters['PageUrl'],
        parameters['URL'],
    ];
    return candidates.some((value: string | undefined): boolean =>
        value !== undefined && /wiki\.biligame\.com/i.test(value));
}

/**
 * Parses an old `vscode://rowewilsonfrederiskholme.wikitext/...` URI.
 *
 * Returns `undefined` unless the URI has a supported action and either an
 * explicit `Site` or clear evidence that it points at BWiki. This is what
 * restricts the compatibility layer to BWiki links.
 */
export function parseLegacyUri(input: string): LegacyUriRequest | undefined {
    let url: URL;
    try {
        url = new URL(input.trim());
    } catch {
        return undefined;
    }
    if (!/^vscode(?:-insiders)?:$/i.test(url.protocol)) {
        return undefined;
    }
    if (url.host.toLowerCase() !== LEGACY_WIKITEXT_AUTHORITY) {
        return undefined;
    }
    const path = url.pathname.replace(/\/+$/, '').toLowerCase();
    const action = ACTIONS[path];
    if (action === undefined) {
        return undefined;
    }
    const query = url.search.startsWith('?') ? url.search.slice(1) : url.search;
    const parameters = parseQuery(query);

    let site: string | undefined;
    const explicitSite = parameters['Site'];
    if (explicitSite !== undefined && explicitSite.length > 0) {
        site = normalizeSiteCode(explicitSite);
        if (site === undefined) {
            return undefined;
        }
    } else {
        if (!hasBWikiHostEvidence(parameters)) {
            return undefined;
        }
        site = inferSiteFromUri(parameters);
    }

    return { action, query, site };
}
