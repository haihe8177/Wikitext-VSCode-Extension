/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { handleLegacyUriString } from '../export_command/uri_function/uri';
import { getBWikiSession } from './session';

interface MenuItem extends vscode.QuickPickItem {
    action: 'switch' | 'login' | 'loginQr' | 'logout' | 'check' | 'restartLsp' | 'output';
}

export function switchWikiFactory() {
    return async function switchWiki(): Promise<void> {
        await getBWikiSession().pickAndSwitchSite();
    };
}

export function checkSessionFactory() {
    return async function checkSession(): Promise<void> {
        await getBWikiSession().checkSession(true);
    };
}

/**
 * Manual compatibility entry point for old Wikitext URIs. VS Code routes the
 * original authority to the original extension, so this command lets scripts
 * and users forward the whole old URI to the BWiki extension instead.
 */
export function openLegacyUriFactory() {
    return async function openLegacyUriCommand(): Promise<void> {
        const input = await vscode.window.showInputBox({
            title: '打开旧版 Wikitext URI',
            prompt: '粘贴 vscode://rowewilsonfrederiskholme.wikitext/... 链接（仅限 BWiki）',
            placeHolder: 'vscode://rowewilsonfrederiskholme.wikitext/PullPage?Title=首页&Site=arknights',
            ignoreFocusOut: true,
        });
        if (input === undefined) {
            return;
        }
        if (!handleLegacyUriString(input)) {
            vscode.window.showErrorMessage(
                '只接受指向 BWiki 的旧版 Wikitext URI（需要 Site 或 wiki.biligame.com 站点信息）。',
            );
        }
    };
}

export function statusMenuFactory() {
    return async function statusMenu(): Promise<void> {
        const session = getBWikiSession();
        const snapshot = session.snapshot;
        const items: MenuItem[] = [
            {
                label: '$(globe) 切换子站…',
                description: snapshot.site,
                action: 'switch',
            },
        ];
        if (snapshot.state === 'authenticated' && snapshot.user !== undefined) {
            items.push({
                label: '$(sign-out) 退出登录',
                description: snapshot.user.name,
                action: 'logout',
            });
        } else {
            items.push(
                {
                    label: '$(device-camera) 扫码登录…',
                    description: snapshot.state === 'expired' ? '登录已失效' : '未登录',
                    action: 'loginQr',
                },
                {
                    label: '$(key) 登录（SESSDATA）…',
                    description: '手动粘贴 Cookie 值',
                    action: 'login',
                },
            );
        }
        items.push(
            {
                label: '$(sync) 立即校验会话',
                description: '检查 SESSDATA 是否仍然有效',
                action: 'check',
            },
            {
                label: '$(refresh) 重启 WikiParser LSP',
                action: 'restartLsp',
            },
            {
                label: '$(output) 显示 BWiki 日志',
                action: 'output',
            },
        );
        const picked = await vscode.window.showQuickPick<MenuItem>(items, {
            title: 'BWiki',
            placeHolder: `当前子站：${snapshot.site}`,
        });
        if (picked === undefined) {
            return;
        }
        switch (picked.action) {
            case 'switch':
                await vscode.commands.executeCommand('bwiki.switchWiki');
                break;
            case 'login':
                await vscode.commands.executeCommand('bwiki.login');
                break;
            case 'loginQr':
                await vscode.commands.executeCommand('bwiki.loginQr');
                break;
            case 'logout':
                await vscode.commands.executeCommand('bwiki.logout');
                break;
            case 'check':
                await vscode.commands.executeCommand('bwiki.checkSession');
                break;
            case 'restartLsp':
                await vscode.commands.executeCommand('bwiki.restartLsp');
                break;
            case 'output':
                session.showLog();
                break;
            default:
                break;
        }
    };
}
