/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { BWikiApiClient } from '../../bwiki/api';
import { getBWikiSession } from '../../bwiki/session';
import { inferSiteFromUri, normalizeSiteCode } from '../../bwiki/site';
import { getDefaultBot } from '../wikimedia_function/bot';
import { Action, alterNativeValues, Prop, RvProp } from '../wikimedia_function/args';
import { getPageCode } from '../wikimedia_function/page';
import { parseArgs } from './uri';

export async function editPage(query: string): Promise<void> {
    // vscode-insiders://haihe8177.bwiki-wikitext/PullPage?Title=1&Site=arknights
    const pars: Record<string, string> = parseArgs(query);

    const title: string | undefined = pars['Title'];
    if (!title) {
        vscode.window.showErrorMessage('The page title is undefined or empty.');
        return undefined;
    }

    let tBot: BWikiApiClient;
    const siteParameter = pars['Site'];
    let site: string | undefined;
    if (siteParameter !== undefined && siteParameter.length > 0) {
        site = normalizeSiteCode(siteParameter);
        if (site === undefined) {
            vscode.window.showErrorMessage(`无法识别 BWiki 子站：“${siteParameter}”。`);
            return undefined;
        }
    } else {
        // The original Wikitext Extension Gadget passes SiteHost/APIPath rather
        // than a site code; infer the sub-site from those parameters.
        site = inferSiteFromUri(pars);
    }
    if (site !== undefined) {
        // A URI is an explicit request to open this page on this sub-site, so
        // switch the current sub-site instead of using a one-off client.
        const client = await getBWikiSession().openSite(site);
        if (client === undefined) {
            return undefined;
        }
        tBot = client;
    } else {
        tBot = await getDefaultBot();
    }

    const args: Record<string, string> = {
        'action': Action.query,
        'prop': Prop.reVisions,
        'rvprop': alterNativeValues(RvProp.content, RvProp.ids),
        'rvslots': '*',
        'titles': title,
    };

    const document: vscode.TextDocument | undefined = await getPageCode(args, tBot);
    if (document === undefined) {
        return undefined;
    }

    vscode.window.showTextDocument(document);
}
