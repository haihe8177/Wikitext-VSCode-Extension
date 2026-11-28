/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as path from 'path';
import { LanguageClient as BrowserLanguageClient } from 'vscode-languageclient/browser';
import { LanguageClient as NodeLanguageClient, ServerOptions } from 'vscode-languageclient/node';
import { BaseLanguageClient, LanguageClientOptions } from 'vscode-languageclient';
import { getCurrentArticleBase, isWikiParserEnabled, shouldSyncWikiParserArticlePath } from '../../bwiki/config';
import { tryGetBWikiSession } from '../../bwiki/session';

export const WIKIPARSER_EXTENSION_ID = 'Bhsd.vscode-extension-wikiparser';
export const WIKITEXT_EXTENSION_ID = 'RoweWilsonFrederiskHolme.wikitext';
export let client: BaseLanguageClient | undefined = undefined;

let conflictWarningShown = false;

export function restartLspFactory(_: unknown, isBrowser: boolean) {
    return async function restartLsp(): Promise<void> {
        await client?.stop();
        await client?.dispose();
        client = undefined;

        if (!isWikiParserEnabled()) {
            return;
        }

        const serverExtension: vscode.Extension<unknown> | undefined = vscode.extensions.getExtension(WIKIPARSER_EXTENSION_ID);

        if (serverExtension === undefined) {
            vscode.window.showWarningMessage(
                `未找到 WikiParser Language Server 扩展（\`${WIKIPARSER_EXTENSION_ID}\`）。请先安装它，`
                + '然后执行 “BWiki: 重启 WikiParser LSP” 或重启 VS Code。',
                '安装 WikiParser',
                '取消',
            ).then((selection: string | undefined) => {
                if (selection === '安装 WikiParser') {
                    vscode.commands.executeCommand('workbench.extensions.search', WIKIPARSER_EXTENSION_ID);
                }
            });
            return;
        }

        if (shouldSyncWikiParserArticlePath()) {
            const configWikiParserServer = vscode.workspace.getConfiguration('wikiparser');
            try {
                // BWiki uses `https://wiki.biligame.com/<site>/` as the article path.
                await configWikiParserServer.update('articlePath', getCurrentArticleBase(), true);
            } catch (error) {
                tryGetBWikiSession()?.log(`Could not sync wikiparser.articlePath: ${error instanceof Error ? error.message : String(error)}`);
            }
        }

        warnAboutCoexistingWikitextExtension();

        const name: string = 'WikiParser Language Server';
        const clientOptions: LanguageClientOptions = {
            documentSelector: [
                { scheme: 'file', language: 'wikitext' },
                { scheme: 'untitled', language: 'wikitext' },
            ],
        };

        if (isBrowser) {
            const serverUri: vscode.Uri | undefined = serverExtension.extensionUri;
            const serverMain: vscode.Uri = vscode.Uri.joinPath(serverUri, 'server', 'dist', 'server.js');
            const worker = new Worker(serverMain.toString(true));
            client = new BrowserLanguageClient('lsp-vscode-extension-wikiparser', name, clientOptions, worker);
        } else {
            const serverPath: string | undefined = serverExtension.extensionPath;
            const serverMain: string = path.join(serverPath, 'server', 'dist', 'server.js');
            const serverOptions: ServerOptions = {
                run: {
                    module: serverMain,
                },
                debug: {
                    module: serverMain,
                    args: ['--debug'],
                },
            };
            client = new NodeLanguageClient(name, serverOptions, clientOptions);
        }
        tryGetBWikiSession()?.log(`Starting WikiParser LSP with articlePath="${getCurrentArticleBase()}".`);
        try {
            await client.start();
        } catch (error) {
            client = undefined;
            const message = error instanceof Error ? error.message : String(error);
            tryGetBWikiSession()?.log(`Failed to start WikiParser LSP: ${message}`);
            vscode.window.showErrorMessage(`无法启动 WikiParser Language Server：${message}`);
        }
    };
}

/**
 * The original Wikitext extension launches the same WikiParser server when its
 * own WikiParser option is enabled. Running both clients would duplicate
 * diagnostics and completion entries, so tell the user once, without blocking
 * either extension.
 */
function warnAboutCoexistingWikitextExtension(): void {
    if (conflictWarningShown) {
        return;
    }
    conflictWarningShown = true;
    const original = vscode.extensions.getExtension(WIKITEXT_EXTENSION_ID);
    if (original === undefined) {
        return;
    }
    const originalEnabled = vscode.workspace.getConfiguration('wikitext').get<boolean>('wikiparser.enable');
    if (originalEnabled === true) {
        void vscode.window.showInformationMessage(
            '检测到原 Wikitext 扩展也启用了 WikiParser。两个扩展会同时启动语言服务器，可能产生重复提示；'
            + '建议只在一个扩展中启用（`bwiki.wikiparser.enable` 或 `wikitext.wikiparser.enable`）。',
            '知道了',
        );
    }
}
