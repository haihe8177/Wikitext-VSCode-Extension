/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { Action, ContextModel, alterNativeValues, Prop } from './args';
import { GetViewResult, ViewConvert } from '../../interface_definition/api_interface/getView';
import { getDefaultBot, switchToSite } from './bot';
import { getContentInfo } from './page';
import { showMWErrorMessage } from './err_msg';
import { BWikiApiClient } from '../../bwiki/api';
import { getCurrentArticleBase, getPreviewOptions } from '../../bwiki/config';

export const PAGE_VIEWER_TYPE = 'bwikiPageViewer';
export const PREVIEWER_TYPE = 'bwikiPreviewer';
const PAGE_VIEWER_CONTEXT = 'bwiki.pageViewerActive';

/**
 * webview panel
 */
let previewCurrentPanel: vscode.WebviewPanel | undefined;

const pageViewerRefreshMap = new Map<vscode.WebviewPanel, () => Promise<void>>();
let currentActivePageViewerRefresh: (() => Promise<void>) | undefined = undefined;

export function getPageViewFactory() {
    return async function getPageView(): Promise<void> {
        const config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration('bwiki');
        const preview = getPreviewOptions();

        const pageTitle: string | undefined = await vscode.window.showInputBox({
            prompt: 'Enter the page name here.',
            ignoreFocusOut: true,
        });
        if (!pageTitle) {
            return undefined;
        }

        const args: Record<string, string> = {
            action: Action.parse,
            page: pageTitle,
            prop: alterNativeValues(
                Prop.text,
                Prop.displayTitle,
                Prop.categoriesHTML,
                (preview.getCss ? Prop.headHTML : undefined),
            ),
        };
        if (config.get('redirects')) {
            args['redirects'] = 'true';
        }

        const tBot: BWikiApiClient | undefined = await getDefaultBot();
        if (!tBot) {
            return undefined;
        }

        showViewer(PAGE_VIEWER_TYPE, 'BWiki Viewer', args, tBot, getCurrentArticleBase());
    };
}

export function refreshCurrentPageViewFactory() {
    return async function refreshCurrentPageView(): Promise<void> {
        if (currentActivePageViewerRefresh) {
            await currentActivePageViewerRefresh();
        }
    };
}

export function getPreviewFactory(extension: vscode.ExtensionContext) {
    return async function getPreview(): Promise<void> {
        const preview = getPreviewOptions();

        /** document text */
        const sourceText: string | undefined = vscode.window.activeTextEditor?.document.getText();
        if (!sourceText) {
            return undefined;
        }
        const contentInfo = getContentInfo(sourceText);

        // Preview the page on the sub-site recorded in PAGE_INFO, even if the
        // current sub-site has been changed since the page was pulled.
        if (contentInfo.info?.site) {
            if (!(await switchToSite(contentInfo.info.site))) {
                return undefined;
            }
        }

        /** arguments */
        const args: Record<string, string | undefined> = {
            'action': Action.parse,
            'text': contentInfo.content,
            'title': !(contentInfo.info?.pageTitle) ? undefined : contentInfo.info.pageTitle,
            'prop': alterNativeValues(
                Prop.text,
                Prop.displayTitle,
                Prop.categoriesHTML,
                (preview.getCss ? Prop.headHTML : undefined),
            ),
            'contentmodel': !(contentInfo.info?.contentModel) ? ContextModel.wikitext : contentInfo.info.contentModel,
            'pst': 'why_not',
            'disableeditsection': 'yes',
        };

        const viewerTitle = 'BWiki Preview';

        // if no panel, create one
        if (!previewCurrentPanel) {
            previewCurrentPanel = vscode.window.createWebviewPanel(
                PREVIEWER_TYPE, viewerTitle, vscode.ViewColumn.Beside, {
                enableScripts: preview.enableJavascript,
            });
            // register for events that release resources.
            previewCurrentPanel.onDidDispose(() => {
                previewCurrentPanel = undefined;
            }, null, extension.subscriptions);
        }

        const tBot: BWikiApiClient | undefined = await getDefaultBot();
        if (!tBot) {
            return undefined;
        }

        showViewer(previewCurrentPanel, viewerTitle, args, tBot, getCurrentArticleBase());
    };
}

/**
 * @param currentPanel where to show
 * @param viewerTitle viewer title
 * @param args post args
 * @param tBot account
 * @param baseURI url base
 * @returns task
 */
export async function showViewer(
    currentPanel: vscode.WebviewPanel | string,
    viewerTitle: string,
    args: Record<string, string | undefined>,
    tBot: BWikiApiClient,
    baseURI: string,
): Promise<void> {
    const preview = getPreviewOptions();

    const barMessage: vscode.Disposable = vscode.window.setStatusBarMessage('BWiki: Getting view...');
    try {
        const result: unknown = await tBot.request(args, { method: 'POST' }); // FIXME: GET method causes 414 error
        const re: GetViewResult = ViewConvert.toResult(result);
        if (!re.parse) {
            return undefined;
        }

        const baseElem = `<base href="${baseURI}" />`;

        const style = `<style>${preview.previewCssStyle}</style>`;

        const htmlHead: string = re.parse.headhtml?.['*']?.replace('<head>', '<head>' + baseElem + style) ?? `<!DOCTYPE html><html><head>${baseElem + style}</head><body>`;
        const htmlText: string = re.parse.text?.['*'] ?? '';
        const htmlCategories: string = re.parse.categorieshtml?.['*'] ? '<hr />' + re.parse.categorieshtml?.['*'] : '';
        const htmlEnd = '</body></html>';

        const html: string = htmlHead + htmlText + htmlCategories + htmlEnd;

        let panel: vscode.WebviewPanel | undefined = undefined;
        if (typeof (currentPanel) === 'string') {
            panel = vscode.window.createWebviewPanel(
                currentPanel,
                viewerTitle,
                vscode.ViewColumn.Active,
                { enableScripts: preview.enableJavascript });
        } else {
            panel = currentPanel;
        }
        panel.webview.html = html;
        panel.title = `${viewerTitle}: ${re.parse.displaytitle}`;

        if (panel.viewType === PAGE_VIEWER_TYPE) {
            const refreshAction = async () => {
                const refreshedBot = await getDefaultBot();
                await showViewer(panel as vscode.WebviewPanel, viewerTitle, args, refreshedBot, baseURI);
            };

            pageViewerRefreshMap.set(panel, refreshAction);
            vscode.commands.executeCommand('setContext', PAGE_VIEWER_CONTEXT, true);
            panel.onDidChangeViewState(e => {
                if (e.webviewPanel.active) {
                    currentActivePageViewerRefresh = pageViewerRefreshMap.get(panel as vscode.WebviewPanel);
                    vscode.commands.executeCommand('setContext', PAGE_VIEWER_CONTEXT, true);
                } else {
                    if (currentActivePageViewerRefresh === pageViewerRefreshMap.get(panel as vscode.WebviewPanel)) {
                        currentActivePageViewerRefresh = undefined;
                        vscode.commands.executeCommand('setContext', PAGE_VIEWER_CONTEXT, false);
                    }
                }
            });
            panel.onDidDispose(() => {
                pageViewerRefreshMap.delete(panel as vscode.WebviewPanel);
                if (currentActivePageViewerRefresh === pageViewerRefreshMap.get(panel as vscode.WebviewPanel)) {
                    currentActivePageViewerRefresh = undefined;
                    vscode.commands.executeCommand('setContext', PAGE_VIEWER_CONTEXT, false);
                }
            });
        }
    }
    catch (error) {
        showMWErrorMessage('getView', error);
    }
    finally {
        barMessage.dispose();
    }
}
