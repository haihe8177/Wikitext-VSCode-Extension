/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { Action, Prop, RvProp, alterNativeValues } from './args';
import { ReadPageConvert, ReadPageResult, Main, Revision, Jump, Page } from '../../interface_definition/api_interface/readPage';
import { getDefaultBot, getLoggedInBot, invalidateSession, switchToSite } from './bot';
import { showMWErrorMessage } from './err_msg';
import { BWikiApiClient, isBWikiApiError, isBWikiSessionExpiredError } from '../../bwiki/api';
import { getCurrentSiteLocation } from '../../bwiki/config';

interface ContentInfo {
    content: string;
    info?: Record<string, string | undefined>;
}

const PAGE_INFO_COMMENT = "Please do not remove this struct. It contains important information about this edit. "
    + "This struct will be removed automatically after you push edits.";

export function postPageFactory() {
    /**
     * Write/Post Page
     */
    return async function postPage(): Promise<void> {
        const wikiContent: string | undefined = vscode.window.activeTextEditor?.document.getText();
        if (wikiContent === undefined) {
            vscode.window.showWarningMessage('There is no active text editor.');
            return undefined;
        }

        const contentInfo: ContentInfo = getContentInfo(wikiContent);

        // The title is part of PAGE_INFO and must not be edited again at publish
        // time; a page pulled from BWiki always records it.
        const wikiTitle: string | undefined = contentInfo.info?.pageTitle?.trim();
        if (!wikiTitle) {
            vscode.window.showErrorMessage(
                '无法发布编辑：PAGE_INFO 中缺少 pageTitle。请先执行 “BWiki: 拉取页面到编辑器”，'
                + '或在 PAGE_INFO 中补全 pageTitle。',
            );
            return undefined;
        }

        // The PAGE_INFO struct records the sub-site the page was pulled from.
        // Publish back to that sub-site even if the user switched elsewhere in
        // the meantime, so an edit cannot accidentally land on the wrong wiki.
        const pageSite = contentInfo.info?.site;
        if (pageSite !== undefined && pageSite.length > 0) {
            if (!(await switchToSite(pageSite))) {
                return undefined;
            }
        }

        const summaryInput: string | undefined = await vscode.window.showInputBox({
            ignoreFocusOut: true,
            prompt: '编辑摘要（可留空）',
            value: '',
        });
        if (summaryInput === undefined) {
            return undefined;
        }
        const wikiSummary: string = summaryInput.trim();

        const tBot: BWikiApiClient | undefined = await getLoggedInBot();
        if (tBot === undefined) {
            vscode.window.showErrorMessage('无法发布编辑：尚未登录 BWiki。');
            return undefined;
        }

        const barMessage: vscode.Disposable = vscode.window.setStatusBarMessage('BWiki: Posting...');
        try {
            // Validate the cookie and fetch the CSRF token before writing. BWiki
            // silently treats an expired cookie as an anonymous visitor, so a
            // write must never rely on the response of the edit request alone.
            await tBot.assertUser();
            const args: Record<string, string> = {
                action: Action.edit,
                title: wikiTitle,
                text: contentInfo.content,
                summary: wikiSummary,
                assert: 'user',
                token: await tBot.getCsrfToken(),
            };
            const result = await tBot.request(args, { method: 'POST' }) as {
                edit?: {
                    nochange?: string;
                    title?: string;
                    pageid?: number;
                    result?: string;
                    contentmodel?: string;
                    watched?: string;
                    oldrevid?: number;
                    newrevid?: number;
                    newtimestamp?: string;
                };
            };
            if (result.edit === undefined) {
                vscode.window.showWarningMessage('BWiki API 返回了无法识别的编辑结果。');
                return undefined;
            }
            if (result.edit.nochange !== undefined) {
                vscode.window.showWarningMessage(
                    `No changes have occurred: "${result.edit.nochange}", Edit page "${result.edit.title}" `
                    + `(Page ID: "${result.edit.pageid}") action status is "${result.edit.result}" `
                    + `with Content Model "${result.edit.contentmodel}".`,
                );
            } else {
                vscode.window.showInformationMessage(
                    `Edit page "${result.edit.title}" (Page ID: "${result.edit.pageid}") action status is `
                    + `"${result.edit.result}" with Content Model "${result.edit.contentmodel}" `
                    + `(Version: "${result.edit.oldrevid}" => "${result.edit.newrevid}", `
                    + `Time: "${result.edit.newtimestamp}").`,
                );
            }
        }
        catch (error) {
            if (isBWikiSessionExpiredError(error)
                || (isBWikiApiError(error) && (error.code === 'assertuserfailed' || error.code === 'notloggedin'))) {
                invalidateSession('BWiki 登录已失效，请重新登录。');
            }
            showMWErrorMessage('postPage', error);
        }
        finally {
            barMessage.dispose();
        }
    };
}

export function pullPageFactory() {
    /**
     * Read/Pull Page
     */
    return async function pullPage(): Promise<void> {
        const config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration('bwiki');

        const tBot: BWikiApiClient = await getDefaultBot();

        const title: string | undefined = await vscode.window.showInputBox({
            prompt: 'Enter the page name here.',
            ignoreFocusOut: true,
        });
        if (!title) {
            return undefined;
        }

        const args: Record<string, string> = {
            action: Action.query,
            prop: Prop.reVisions,
            rvprop: alterNativeValues(RvProp.content, RvProp.ids),
            rvslots: '*',
            titles: title,
        };
        if (config.get('redirects')) {
            args['redirects'] = 'true';
        }

        const document: vscode.TextDocument | undefined = await getPageCode(args, tBot);
        if (document === undefined) {
            return undefined;
        }

        vscode.window.showTextDocument(document);
    };
}

export function closeEditorFactory() {
    return async function closeEditor(): Promise<void> {
        const editor: vscode.TextEditor | undefined = vscode.window.activeTextEditor;

        await editor?.edit((editBuilder: vscode.TextEditorEdit): void =>
            // delete all text
            editBuilder.delete(
                new vscode.Range( // the range of all document: from the beginning to the end
                    new vscode.Position(0, 0), // beginning
                    editor.document.lineAt(editor.document.lineCount - 1).rangeIncludingLineBreak.end, // end
                ),
            ),
        ).then(() =>
            // close the activate editor
            vscode.commands.executeCommand('workbench.action.closeActiveEditor'),
        );
    };
}

type PageInfo = 'site' | 'pageTitle' | 'pageID' | 'revisionID' | 'contentModel' | 'contentFormat';

export async function getPageCode(args: Record<string, string>, tBot: BWikiApiClient): Promise<vscode.TextDocument | undefined> {
    const siteCode: string = tBot.siteCode ?? getCurrentSiteLocation().site;
    function modelNameToLanguage(modelName: string | undefined): string {
        switch (modelName) {
            case undefined:
                return 'wikitext';
            case 'flow-board':
            case 'json':
                return 'jsonc';
            case 'sanitized-css':
                return 'css';
            case 'Scribunto':
                return 'lua';
            default:
                return modelName;
        }
    }
    function getInfoHead(info: Record<PageInfo, string | undefined>): string {
        const commentList: Record<string, [string, string] | undefined> = {
            wikitext: ['', ''],
            jsonc: ['/*', '*/'],
            lua: ['--[=[', '--]=]'],
            javascript: ['/*', '*/'],
            css: ['/*', '*/'],
            php: ['/*', '*/'],
        };
        const headInfo: Record<string, string | undefined> = {
            comment: PAGE_INFO_COMMENT,
            ...info,
        };
        const infoLine: string = Object.keys(headInfo)
            .map((key: string) => `    ${key} = #${headInfo[key] ?? ''}#`)
            .join('\r');
        const comment: [string, string] | undefined = commentList[modelNameToLanguage(info?.contentModel)];
        if (comment === undefined) {
            throw new Error(`Unsupported content model: ${info?.contentModel}. Please report this issue to the author of this extension.`);
        }
        return comment.join(`<%-- [PAGE_INFO]
${infoLine}
[END_PAGE_INFO] --%>`);
    }

    const barMessage: vscode.Disposable = vscode.window.setStatusBarMessage('BWiki: Getting code...');
    try {
        const result: unknown = await tBot.request(args, { method: 'GET' });
        const re: ReadPageResult = ReadPageConvert.toResult(result);
        if (re.query?.interwiki) {
            vscode.window.showWarningMessage(
                `Interwiki page "${re.query.interwiki[0]?.title}" in space "${re.query.interwiki[0]?.iw}" `
                + 'are currently not supported. Please switch to the correct sub-site instead.',
            );
        }

        const page: Page | undefined = re.query?.pages?.[Object.keys(re.query.pages)[0]!];
        if (!page) {
            return undefined;
        }

        const revision: Revision | undefined = page.revisions?.[0];
        const content: Main | Revision | undefined = revision?.slots?.main || revision;
        const normalized: Jump | undefined = re.query?.normalized?.[0];
        const redirects: Jump | undefined = re.query?.redirects?.[0];

        vscode.window.showInformationMessage(
            `Opened page "${page.title}" on "${siteCode}" with Model ${content?.contentmodel}.`
            + (normalized ? ` Normalized: ${normalized.from} => ${normalized.to}` : '')
            + (redirects ? ` Redirect: ${redirects.from} => ${redirects.to}` : ''),
        );

        if (page.missing !== undefined || page.invalid !== undefined) {
            const choice: string | undefined = await vscode.window.showWarningMessage(
                `The page "${page.title}" you are looking for does not exist. ${page.invalidreason ?? ''}`.trim()
                + ' Do you want to create one?', 'Yes', 'No');
            if (choice === 'Yes') {
                const info: Record<PageInfo, string | undefined> = {
                    site: siteCode,
                    pageTitle: page.title,
                    pageID: undefined,
                    revisionID: undefined,
                    contentModel: undefined,
                    contentFormat: undefined,
                };
                const infoHead: string = getInfoHead(info);
                const textDocument: vscode.TextDocument = await vscode.workspace.openTextDocument({
                    language: info.contentModel ?? 'wikitext',
                    content: infoHead + '\r\r',
                });
                return textDocument;
            } else {
                return undefined;
            }
        } else {
            const info: Record<PageInfo, string | undefined> = {
                site: siteCode,
                pageTitle: page.title,
                pageID: page.pageid?.toString(),
                revisionID: revision?.revid?.toString(),
                contentModel: content?.contentmodel,
                contentFormat: content?.contentformat,
            };
            const infoHead: string = getInfoHead(info);
            const textDocument: vscode.TextDocument = await vscode.workspace.openTextDocument({
                language: modelNameToLanguage(info.contentModel),
                content: infoHead + '\r\r' + content?.['*'],
            });
            return textDocument;
        }
    }
    catch (error) {
        showMWErrorMessage('getPageCode', error);
    }
    finally {
        barMessage.dispose();
    }
}

export function getContentInfo(content: string): ContentInfo {
    const info: string | undefined = content.match(
        /(?<=<%--\s*\[PAGE_INFO\])[\s\S]*?(?=\[END_PAGE_INFO\]\s*--%>)/,
    )?.[0];

    let pageInfo: Record<PageInfo, string | undefined> | undefined;
    if (info) {
        const getInfo = (infoName: PageInfo): string | undefined => {
            const nameFirst: string = infoName[0]!;
            const nameRest: string = infoName.substring(1);
            const reg = new RegExp(`(?<=[${nameFirst.toLowerCase()}${nameFirst.toUpperCase()}]${nameRest}\\s*=\\s*#).*?(?=#)`);
            return info.match(reg)?.[0];
        };
        pageInfo = {
            site: getInfo('site'),
            pageTitle: getInfo('pageTitle'),
            pageID: getInfo('pageID'),
            revisionID: getInfo('revisionID'),
            contentModel: getInfo('contentModel'),
            contentFormat: getInfo('contentFormat'),
        };

        content = content.replace(/\s*(?:\/\*|--\[=\[)?\s*<%--\s*\[PAGE_INFO\][\s\S]*?\[END_PAGE_INFO\]\s*--%>\s*(?:\*\/|--\]=\])?\s*/, '');
    }

    return { content, info: pageInfo };
}
