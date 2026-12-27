/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { closeEditorFactory } from './export_command/wikimedia_function/page';
import { WikitextCommandRegistrar } from './export_command/commandRegistrar';
import { client, restartLspFactory } from './export_command/vscode_function/wikiparser';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    function showUnsupportedMessageFactory() {
        return () => {
            vscode.window.showErrorMessage('BWiki 的网络与登录功能暂不支持 Web 版扩展，请在桌面版 VS Code 中使用。');
        };
    }

    console.log('BWiki Wikitext Extension (web) is active.');

    const commandRegister = new WikitextCommandRegistrar(context, true);
    // BWiki session
    commandRegister.register('login', showUnsupportedMessageFactory);
    commandRegister.register('loginQr', showUnsupportedMessageFactory);
    commandRegister.register('logout', showUnsupportedMessageFactory);
    commandRegister.register('switchWiki', showUnsupportedMessageFactory);
    commandRegister.register('checkSession', showUnsupportedMessageFactory);
    commandRegister.register('openLegacyUri', showUnsupportedMessageFactory);
    commandRegister.register('statusMenu', showUnsupportedMessageFactory);
    // Core
    commandRegister.register('readPage', showUnsupportedMessageFactory);
    commandRegister.register('writePage', showUnsupportedMessageFactory);
    commandRegister.register('closeEditor', closeEditorFactory);
    // View
    commandRegister.register('getPreview', showUnsupportedMessageFactory);
    commandRegister.register('viewPage', showUnsupportedMessageFactory);
    commandRegister.register('refreshPageView', showUnsupportedMessageFactory);
    // Cite
    commandRegister.register('citeWeb', showUnsupportedMessageFactory);
    // Lsp
    commandRegister.register('restartLsp', restartLspFactory);

    await vscode.commands.executeCommand('bwiki.restartLsp');
}

export async function deactivate(): Promise<void> {
    await client?.stop();
    console.log('BWiki Wikitext Extension is deactivate.');
}
