/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { BWikiApiClient } from '../../bwiki/api';
import { getCurrentSiteLocation, getPreviewOptions } from '../../bwiki/config';
import { getBWikiSession } from '../../bwiki/session';
import { buildSiteUrls, inferSiteFromUri, normalizeSiteCode } from '../../bwiki/site';
import { getDefaultBot } from '../wikimedia_function/bot';
import { Action, alterNativeValues, Prop } from '../wikimedia_function/args';
import { PAGE_VIEWER_TYPE, showViewer } from '../wikimedia_function/view';
import { parseArgs } from './uri';

export async function viewPage(query: string): Promise<void> {
    function setArgs(par: string, defaultValue?: string): void {
        const value = pars[par] ?? defaultValue;
        if (value !== undefined) {
            args[par.toLowerCase()] = value;
        }
    }

    const preview = getPreviewOptions();
    const pars: Record<string, string> = parseArgs(query);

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
        // A URI is an explicit request to view this page on this sub-site, so
        // switch the current sub-site instead of using a one-off client.
        const client = await getBWikiSession().openSite(site);
        if (client === undefined) {
            return undefined;
        }
        tBot = client;
    } else {
        tBot = await getDefaultBot();
    }
    const baseHref: string = buildSiteUrls(getCurrentSiteLocation()).articleBase;

    // args value
    const args: Record<string, string> = { 'action': Action.parse };
    setArgs('Prop', alterNativeValues(
        Prop.text,
        Prop.displayTitle,
        Prop.categoriesHTML,
        (preview.getCss ? Prop.headHTML : undefined),
    ));
    const undefParNames: string[] = ['Text', 'Title', 'Summary', 'RevID', 'Page',
        'PageID', 'OldID', 'Redirects', 'OnlyPST', 'Section',
        'SectionTitle', 'UseSkin', 'ContentFormat', 'ContentModel'];
    undefParNames.forEach((value: string): void => setArgs(value));
    setArgs('PST', 'true');

    showViewer(PAGE_VIEWER_TYPE, 'BWiki Viewer', args, tBot, baseHref);
}
