/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { LEGACY_WIKITEXT_AUTHORITY, parseLegacyUri } from '../../bwiki/legacyUri';
import { editPage } from './editPage';
import { viewPage } from './viewPage';
import { writeLine } from './writeLine';

export function baseUriProcess(uri: vscode.Uri): void {
    // vscode://haihe8177.wikitext-bwiki/WriteLine?你好，世界！
    //
    // VS Code normally routes vscode://<authority> to the extension whose id is
    // the authority, so the original Wikitext authority is handled here only if
    // it is explicitly passed to us (for example by a test or a future shim).
    if (uri.authority.toLowerCase() === LEGACY_WIKITEXT_AUTHORITY) {
        handleLegacyUriString(uri.toString());
        return;
    }
    switch (uri.path) {
        case "/WriteLine":
        case "/Write":
            writeLine(uri.query);
            break;
        case "/Edit":
        case "/EditPage":
        case "/PullPage":
        case "/ReadPage":
            editPage(uri.query);
            break;
        case "/ViewPage":
            viewPage(uri.query);
            break;
        case "/Open":
        case "/Legacy":
        case "/LegacyUri":
        case "/HandleUri":
            openLegacyUri(uri.query);
            break;
        default:
            break;
    }
}

/**
 * Compatibility entry point for old Wikitext URIs. The URI must be passed with
 * its `uri` (or `url`) query parameter URL-encoded, for example:
 *
 * vscode://haihe8177.wikitext-bwiki/Open?uri=vscode%3A%2F%2Frowewilsonfrederiskholme.wikitext%2FPullPage%3FTitle%3D...
 */
export function openLegacyUri(query: string): void {
    const parameters = parseArgs(query);
    const raw = parameters['uri'] ?? parameters['url'] ?? parameters['URI'] ?? parameters['Url'];
    if (raw === undefined || raw.length === 0) {
        vscode.window.showErrorMessage('缺少 uri 参数，无法打开旧版 Wikitext URI。');
        return;
    }
    // parseArgs already decodes percent-encoded values.
    if (!handleLegacyUriString(raw)) {
        vscode.window.showErrorMessage(
            '该 URI 不受支持，或未指向 BWiki。仅接受旧版 Wikitext 扩展的 PullPage/ViewPage/Write 等路径，'
            + '且需要包含 Site 或 wiki.biligame.com 的站点信息。',
        );
    }
}

/**
 * Parses and dispatches an old Wikitext URI. Returns `false` when the URI is
 * malformed or does not target BWiki.
 */
export function handleLegacyUriString(input: string): boolean {
    const request = parseLegacyUri(input);
    if (request === undefined) {
        return false;
    }
    let query = request.query;
    if (request.site !== undefined) {
        query += `${query.length > 0 ? '&' : ''}Site=${encodeURIComponent(request.site)}`;
    }
    switch (request.action) {
        case 'edit':
            void editPage(query);
            return true;
        case 'view':
            void viewPage(query);
            return true;
        case 'write':
            writeLine(query);
            return true;
        default:
            return false;
    }
}

export function parseArgs(query: string): Record<string, string> {
    const decode = (value: string): string => {
        try {
            return decodeURIComponent(value);
        } catch {
            return value;
        }
    };
    const queries: string[] = query.split("&");
    const pars: Record<string, string> = {};
    for (const item of queries) {
        const eq: number = item.indexOf("=");
        if (eq >= 0) {
            pars[decode(item.substring(0, eq))] = decode(item.substring(eq + 1));
        } else {
            pars[decode(item)] = '';
        }
    }
    return pars;
}
