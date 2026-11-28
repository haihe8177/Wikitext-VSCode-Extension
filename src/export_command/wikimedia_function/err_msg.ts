/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import {
    isBWikiApiError,
    isBWikiBlockedError,
    isBWikiSessionExpiredError,
} from '../../bwiki/api';

export function showMWErrorMessage(name: string, error: unknown, moreInfo = ''): void {
    const suffix = moreInfo.trim() ? ` ${moreInfo.trim()}` : '';
    if (isBWikiBlockedError(error)) {
        vscode.window.showWarningMessage(`${error.message}${suffix}`);
        return;
    }
    if (isBWikiSessionExpiredError(error)) {
        vscode.window.showErrorMessage(`${error.message}${suffix}`);
        return;
    }
    if (isBWikiApiError(error)) {
        vscode.window.showErrorMessage(`BWiki API 错误（${error.code}）：${error.info}${suffix}`);
        return;
    }
    if (error instanceof Error) {
        vscode.window.showErrorMessage(`BWiki 错误（${name}）：${error.message}${suffix}`);
        return;
    }
    vscode.window.showErrorMessage(`BWiki 错误（${name}）：${JSON.stringify(error)}${suffix}`);
}
