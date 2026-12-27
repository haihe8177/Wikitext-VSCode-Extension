/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { getPageViewFactory, getPreviewFactory, refreshCurrentPageViewFactory } from './export_command/wikimedia_function/view';
import { loginFactory, loginQrFactory, logoutFactory } from './export_command/wikimedia_function/bot';
import { closeEditorFactory, postPageFactory, pullPageFactory } from './export_command/wikimedia_function/page';
import { baseUriProcess } from './export_command/uri_function/uri';
import { addWebCiteFactory } from './export_command/cite_function/web';
import { WikitextCommandRegistrar } from './export_command/commandRegistrar';
import { client, restartLspFactory } from './export_command/vscode_function/wikiparser';
import { checkSessionFactory, openLegacyUriFactory, statusMenuFactory, switchWikiFactory } from './bwiki/commands';
import { initBWikiSession } from './bwiki/session';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    console.log('BWiki Wikitext Extension is active.');

    // URI
    context.subscriptions.push(vscode.window.registerUriHandler({ handleUri: baseUriProcess }));

    const session = initBWikiSession(context);

    const commandRegistrar = new WikitextCommandRegistrar(context, false);
    // BWiki session
    commandRegistrar.register('login', loginFactory);
    commandRegistrar.register('loginQr', loginQrFactory);
    commandRegistrar.register('logout', logoutFactory);
    commandRegistrar.register('switchWiki', switchWikiFactory);
    commandRegistrar.register('checkSession', checkSessionFactory);
    commandRegistrar.register('openLegacyUri', openLegacyUriFactory);
    commandRegistrar.register('statusMenu', statusMenuFactory);
    // Core
    commandRegistrar.register('readPage', pullPageFactory);
    commandRegistrar.register('writePage', postPageFactory);
    commandRegistrar.register('closeEditor', closeEditorFactory);
    // View
    commandRegistrar.register('getPreview', getPreviewFactory);
    commandRegistrar.register('viewPage', getPageViewFactory);
    commandRegistrar.register('refreshPageView', refreshCurrentPageViewFactory);
    // Cite
    commandRegistrar.register('citeWeb', addWebCiteFactory);
    // Lsp
    commandRegistrar.register('restartLsp', restartLspFactory);

    await session.initialize();
    await vscode.commands.executeCommand('bwiki.restartLsp');
}

export async function deactivate(): Promise<void> {
    await client?.stop();
    console.log('BWiki Wikitext Extension is deactivate.');
}
