/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import {
    BWikiApiClient,
    BWikiBlockedError,
    BWikiError,
    BWikiSiteInfo,
    BWikiUserInfo,
    isBWikiSessionExpiredError,
} from './api';
import {
    getAutoLoginMode,
    getConfiguredSite,
    getCurrentSiteLocation,
    getLocationForSite,
    getRequestIntervalMs,
    persistSite,
} from './config';
import {
    BWikiSiteLocation,
    buildSiteUrls,
    extractSessdata,
    normalizeSiteCode,
    resolveSiteLocation,
} from './site';
import { extractPageInfoSite } from './pageInfo';
import { generateBWikiQrCode, pollBWikiQrCode } from './qrLogin';
import QRCode from 'qrcode';

export interface BWikiSessionSnapshot {
    state: SessionState;
    site: string;
    user?: BWikiUserInfo;
    lastCheckedAt?: number;
    lastError?: string;
}

export type SessionState = 'unknown' | 'anonymous' | 'authenticated' | 'expired';

const SECRET_KEY = 'bwiki.sessdata';
const RECENT_SITES_KEY = 'bwiki.recentSites';
const SITE_NAMES_KEY = 'bwiki.siteNames';
const MAX_RECENT_SITES = 12;

interface SiteQuickPickItem extends vscode.QuickPickItem {
    site?: string;
    custom?: boolean;
}

interface LoginMethodItem extends vscode.QuickPickItem {
    method: 'qr' | 'sessdata';
}

export class BWikiSession implements vscode.Disposable {
    private readonly context: vscode.ExtensionContext;
    private readonly disposables: vscode.Disposable[] = [];
    private readonly changeEmitter = new vscode.EventEmitter<BWikiSessionSnapshot>();
    private readonly siteInfoCache = new Map<string, BWikiSiteInfo>();
    private readonly output: vscode.OutputChannel;
    private readonly statusBar: vscode.StatusBarItem;

    private client: BWikiApiClient;
    private location: BWikiSiteLocation;
    private sessdata: string | undefined;
    private state: SessionState = 'unknown';
    private user: BWikiUserInfo | undefined;
    private lastCheckedAt: number | undefined;
    private lastError: string | undefined;
    private lastExpiredNoticeAt = 0;
    private checkPromise: Promise<boolean> | undefined;
    private loggingIn = false;
    private switching = false;
    private generation = 0;
    private pageInfoSite = false;
    private disposed = false;

    public readonly onDidChange: vscode.Event<BWikiSessionSnapshot> = this.changeEmitter.event;

    public constructor(context: vscode.ExtensionContext) {
        this.context = context;
        this.output = vscode.window.createOutputChannel('BWiki');
        this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
        this.statusBar.command = 'bwiki.statusMenu';
        this.location = this.safeCurrentLocation();
        this.client = this.createClient(this.location);
        this.disposables.push(this.output, this.statusBar, this.changeEmitter);
        this.disposables.push(vscode.workspace.onDidChangeConfiguration((event: vscode.ConfigurationChangeEvent): void => {
            this.onConfigurationChanged(event);
        }));
        this.disposables.push(vscode.window.onDidChangeActiveTextEditor((): void => {
            this.refreshPageInfoContext();
        }));
        this.disposables.push(vscode.workspace.onDidChangeTextDocument((event: vscode.TextDocumentChangeEvent): void => {
            if (event.document === vscode.window.activeTextEditor?.document) {
                this.refreshPageInfoContext();
            }
        }));
    }

    public async initialize(): Promise<void> {
        try {
            const stored = await this.context.secrets.get(SECRET_KEY);
            this.sessdata = stored !== undefined && stored.trim().length > 0 ? stored.trim() : undefined;
        } catch (error) {
            this.sessdata = undefined;
            this.log(`Could not read the stored SESSDATA secret: ${error instanceof Error ? error.message : String(error)}`);
        }
        this.state = this.sessdata === undefined ? 'anonymous' : 'unknown';
        this.rebuildClient();
        this.updateStatusBar();
        this.log(`Extension activated. site="${this.location.site}", session=${this.state}. Session validation is deferred until use.`);
        this.refreshPageInfoContext(true);
    }

    public get site(): string {
        return this.location.site;
    }

    public get sessionState(): SessionState {
        return this.state;
    }

    public get snapshot(): BWikiSessionSnapshot {
        const snapshot: BWikiSessionSnapshot = {
            state: this.state,
            site: this.location.site,
        };
        if (this.user !== undefined) {
            snapshot.user = this.user;
        }
        if (this.lastCheckedAt !== undefined) {
            snapshot.lastCheckedAt = this.lastCheckedAt;
        }
        if (this.lastError !== undefined) {
            snapshot.lastError = this.lastError;
        }
        return snapshot;
    }

    /** A client for the current sub-site. Anonymous reads are allowed. */
    public getClient(): BWikiApiClient {
        return this.client;
    }

    /** A one-off client for another sub-site on the same farm. */
    public getClientForSite(site: string): BWikiApiClient {
        const normalized = normalizeSiteCode(site) ?? site;
        return this.createClient(getLocationForSite(normalized));
    }

    public getLocationForSite(site: string): BWikiSiteLocation {
        const normalized = normalizeSiteCode(site);
        return normalized === undefined ? getLocationForSite(site) : getLocationForSite(normalized);
    }

    /**
     * Returns a client with a verified login, prompting for SESSDATA when
     * needed. Returns `undefined` when the user declines or the session cannot
     * be verified.
     */
    public async getAuthenticatedClient(): Promise<BWikiApiClient | undefined> {
        if (this.state === 'authenticated' && this.user !== undefined) {
            return this.client;
        }
        if (this.sessdata === undefined) {
            return (await this.promptForLogin('需要登录 BWiki 才能执行此操作。')) ? this.client : undefined;
        }
        if (this.state === 'unknown') {
            const alive = await this.checkSession(false, false);
            if (alive) {
                return this.client;
            }
            if (this.state === 'unknown') {
                // The failure was transient (network or EdgeOne cooldown).
                this.showError(`无法校验 BWiki 登录状态：${this.lastError ?? '未知错误'}`);
                return undefined;
            }
        }
        if (this.state === 'expired') {
            return (await this.promptForLogin('BWiki 登录已失效，请重新登录。')) ? this.client : undefined;
        }
        return (await this.promptForLogin('需要登录 BWiki 才能执行此操作。')) ? this.client : undefined;
    }

    /** Prompts for a SESSDATA value and validates it. */
    public async login(interactive = true): Promise<boolean> {
        if (this.loggingIn) {
            return this.state === 'authenticated';
        }
        this.loggingIn = true;
        try {
            const input = await vscode.window.showInputBox({
                password: true,
                ignoreFocusOut: true,
                title: 'BWiki 登录',
                prompt: '粘贴 wiki.biligame.com 的 SESSDATA Cookie 值（也可直接粘贴整段 Cookie）',
                placeHolder: 'SESSDATA=...',
                validateInput: (value: string): string | undefined => {
                    if (!value.trim()) {
                        return 'SESSDATA 不能为空。';
                    }
                    return extractSessdata(value) === undefined ? '无法识别 SESSDATA，请检查是否复制完整。' : undefined;
                },
            });
            if (input === undefined) {
                return false;
            }
            const candidate = extractSessdata(input);
            if (candidate === undefined) {
                this.showError('SESSDATA 格式无效，未做任何修改。');
                return false;
            }
            return await this.applySessionCandidate(candidate, interactive);
        } finally {
            this.loggingIn = false;
        }
    }

    /** Starts Bilibili QR-code sign-in and waits until the user scans it. */
    public async loginWithQr(interactive = true): Promise<boolean> {
        if (this.loggingIn) {
            return this.state === 'authenticated';
        }
        this.loggingIn = true;
        try {
            return await this.performQrLogin(interactive);
        } finally {
            this.loggingIn = false;
        }
    }

    private async applySessionCandidate(candidate: string, interactive: boolean): Promise<boolean> {
        const previous = this.sessdata;
        this.sessdata = candidate;
        this.rebuildClient();
        try {
            const user = await this.client.getUserInfo(true);
            if (user.anonymous) {
                this.sessdata = previous;
                this.rebuildClient();
                this.showError('SESSDATA 无效或已过期，未做任何修改。');
                return false;
            }
            await this.context.secrets.store(SECRET_KEY, this.sessdata ?? candidate);
            this.state = 'authenticated';
            this.user = user;
            this.lastCheckedAt = Date.now();
            this.lastError = undefined;
            this.updateStatusBar();
            this.emitChange();
            this.log(`Signed in as "${user.name}" (id=${user.id}) on "${this.location.site}".`);
            if (interactive) {
                vscode.window.showInformationMessage(`BWiki 登录成功：${user.name}（用户 ID ${user.id}）。`);
            }
            return true;
        } catch (error) {
            this.sessdata = previous;
            this.rebuildClient();
            this.reportLoginError(error);
            return false;
        }
    }

    private async performQrLogin(interactive: boolean): Promise<boolean> {
        let qr;
        try {
            qr = await generateBWikiQrCode();
        } catch (error) {
            this.reportLoginError(error);
            return false;
        }
        let image: string;
        try {
            image = await QRCode.toDataURL(qr.url, { errorCorrectionLevel: 'M', margin: 1, width: 280 });
        } catch (error) {
            this.showError(`无法生成 BWiki 登录二维码：${error instanceof Error ? error.message : String(error)}`);
            return false;
        }

        const panel = vscode.window.createWebviewPanel(
            'bwiki.loginQr',
            'BWiki 扫码登录',
            vscode.ViewColumn.Active,
            { enableScripts: true, retainContextWhenHidden: true },
        );
        let cancelled = false;
        const disposeListener = panel.onDidDispose((): void => { cancelled = true; });
        const setStatus = (text: string): void => {
            if (!cancelled) {
                void panel.webview.postMessage({ type: 'status', text });
            }
        };
        panel.webview.html = this.renderQrLoginHtml(image, '请使用哔哩哔哩 App 扫描二维码。');
        this.log(`QR login started for site "${this.location.site}".`);

        const deadline = Date.now() + 180000;
        let finalMessage = '二维码已失效，请重新运行登录。';
        try {
            while (!cancelled && Date.now() < deadline) {
                await new Promise<void>((resolve: () => void): void => {
                    setTimeout(resolve, 2000);
                });
                if (cancelled) {
                    break;
                }
                let result;
                try {
                    result = await pollBWikiQrCode(qr.qrcodeKey);
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    this.log(`QR poll failed: ${message}`);
                    setStatus(`网络错误：${message}`);
                    continue;
                }
                if (result.status === 'waiting' || result.status === 'scanned') {
                    setStatus(result.message);
                    continue;
                }
                if (result.status === 'success' && result.sessdata !== undefined) {
                    return await this.applySessionCandidate(result.sessdata, interactive);
                }
                finalMessage = result.message;
                break;
            }
            if (!cancelled) {
                vscode.window.showWarningMessage(finalMessage);
            }
            return false;
        } finally {
            disposeListener.dispose();
            if (!cancelled) {
                panel.dispose();
            }
        }
    }

    private renderQrLoginHtml(qrDataUrl: string, initialStatus: string): string {
        const nonce = Math.random().toString(36).slice(2);
        const escape = (value: string): string => value
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
        return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>BWiki 扫码登录</title>
    <style>
        body { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 90vh; margin: 0; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
        h1 { font-size: 1.4em; margin: 0 0 8px; }
        img { width: 280px; height: 280px; background: #fff; padding: 12px; border-radius: 8px; }
        #status { margin-top: 16px; font-size: 1.1em; }
        .hint { opacity: 0.75; margin-top: 8px; }
    </style>
</head>
<body>
    <h1>BWiki 扫码登录</h1>
    <img src="${escape(qrDataUrl)}" alt="BWiki 登录二维码">
    <p id="status">${escape(initialStatus)}</p>
    <p class="hint">使用哔哩哔哩 App 扫码，并在手机上确认；关闭此页面可取消。</p>
    <script nonce="${nonce}">
        const vscode = acquireVsCodeApi();
        window.addEventListener('message', (event) => {
            const message = event.data;
            if (message && message.type === 'status') {
                document.getElementById('status').textContent = message.text;
            }
        });
    </script>
</body>
</html>`;
    }

    /** Called by write operations when BWiki reports an invalid session. */
    public invalidateSession(reason = 'BWiki 登录已失效，请重新登录。'): void {
        this.markExpired(reason, false, false);
        this.emitChange();
    }

    public async logout(): Promise<void> {
        try {
            await this.context.secrets.delete(SECRET_KEY);
        } catch (error) {
            this.log(`Could not delete the SESSDATA secret: ${error instanceof Error ? error.message : String(error)}`);
        }
        this.sessdata = undefined;
        this.user = undefined;
        this.state = 'anonymous';
        this.lastError = undefined;
        this.lastCheckedAt = undefined;
        this.client.clearSessionState();
        this.rebuildClient();
        this.updateStatusBar();
        this.emitChange();
        this.log('Signed out; the local SESSDATA secret was deleted.');
        vscode.window.showInformationMessage('已退出 BWiki 登录，本地保存的 SESSDATA 已删除。');
    }

    /** Validates the session now. Returns whether it is authenticated. */
    public checkSession(manual = true, notify = true): Promise<boolean> {
        if (this.checkPromise !== undefined) {
            return this.checkPromise;
        }
        const promise = this.runCheckSession(manual, notify);
        this.checkPromise = promise;
        void promise.then(
            (): void => { this.checkPromise = undefined; },
            (): void => { this.checkPromise = undefined; },
        );
        return promise;
    }

    private async runCheckSession(manual: boolean, notify: boolean): Promise<boolean> {
        if (this.sessdata === undefined) {
            this.state = 'anonymous';
            this.user = undefined;
            this.updateStatusBar();
            this.emitChange();
            if (manual) {
                vscode.window.showInformationMessage('尚未登录 BWiki，请执行 “BWiki: 扫码登录” 或 “BWiki: 登录（SESSDATA）”。');
            }
            return false;
        }
        try {
            const user = await this.client.getUserInfo(true);
            if (user.anonymous) {
                this.markExpired('SESSDATA 已失效或不再被识别。', manual, notify);
                return false;
            }
            this.state = 'authenticated';
            this.user = user;
            this.lastCheckedAt = Date.now();
            this.lastError = undefined;
            this.log(`Session check OK: "${user.name}" on "${this.location.site}".`);
            if (manual) {
                vscode.window.showInformationMessage(`BWiki 会话有效：${user.name}（用户 ID ${user.id}）。`);
            }
            return true;
        } catch (error) {
            this.lastError = error instanceof Error ? error.message : String(error);
            this.log(`Session check failed: ${this.lastError}`);
            if (isBWikiSessionExpiredError(error)) {
                this.markExpired('SESSDATA 已失效或不再被识别。', manual, notify);
                return false;
            }
            if (manual) {
                this.showError(`BWiki 会话校验失败：${this.lastError}`);
            }
            return false;
        } finally {
            this.updateStatusBar();
            this.emitChange();
        }
    }

    /** Switches to another sub-site, validating it first when possible. */
    public async switchSite(site: string, interactive = true): Promise<boolean> {
        const normalized = normalizeSiteCode(site);
        if (normalized === undefined) {
            this.showError(`“${site}” 不是合法的 BWiki 子站代号。`);
            return false;
        }
        if (normalized === this.location.site) {
            if (interactive) {
                vscode.window.showInformationMessage(`当前已经在 BWiki 子站 “${normalized}”。`);
            }
            return true;
        }
        if (this.switching) {
            return false;
        }
        this.switching = true;
        try {
            let info: BWikiSiteInfo | undefined;
            const probe = this.createClient(getLocationForSite(normalized));
            try {
                info = await probe.getSiteInfo();
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.log(`Site validation failed for "${normalized}": ${message}`);
                if (interactive) {
                    const choice = await vscode.window.showWarningMessage(
                        `无法验证子站 “${normalized}”：${message}`,
                        { modal: true },
                        '仍然切换',
                    );
                    if (choice !== '仍然切换') {
                        return false;
                    }
                } else {
                    return false;
                }
            }
            if (info !== undefined) {
                this.siteInfoCache.set(normalized, info);
                await this.rememberSiteName(normalized, info.sitename);
            }
            if (!(await this.applySite(normalized))) {
                return false;
            }
            this.log(`Switched to site "${normalized}"${info?.sitename ? ` (${info.sitename})` : ''}.`);
            if (interactive) {
                vscode.window.showInformationMessage(
                    `已切换到 BWiki 子站 “${normalized}”${info?.sitename ? `（${info.sitename}）` : ''}。`,
                );
            }
            return true;
        } finally {
            this.switching = false;
        }
    }

    /**
     * Applies a sub-site without interactive validation. Used by URI handlers
     * and PAGE_INFO metadata, which already carry an explicit site and should
     * switch immediately rather than showing a confirmation dialog.
     */
    public async openSite(site: string): Promise<BWikiApiClient | undefined> {
        const normalized = normalizeSiteCode(site);
        if (normalized === undefined) {
            this.showError(`“${site}” 不是合法的 BWiki 子站代号。`);
            return undefined;
        }
        if (normalized === this.location.site) {
            return this.client;
        }
        if (this.switching) {
            this.showError('正在切换 BWiki 子站，请稍后重试。');
            return undefined;
        }
        this.switching = true;
        try {
            if (!(await this.applySite(normalized))) {
                return undefined;
            }
            this.log(`Switched to site "${normalized}" (URI/metadata).`);
            return this.client;
        } finally {
            this.switching = false;
        }
    }

    private async applySite(normalized: string): Promise<boolean> {
        await persistSite(normalized);
        if (getConfiguredSite() !== normalized) {
            this.showError(`无法切换到 “${normalized}”：当前工作区的 bwiki.site 设置覆盖了用户设置。`);
            return false;
        }
        this.rebuildClient();
        this.rememberRecentSite(normalized);
        this.updateStatusBar();
        this.emitChange();
        void this.restartLsp();
        return true;
    }

    public async pickAndSwitchSite(): Promise<void> {
        const recent = this.recentSites();
        const current = this.location.site;
        const names = this.siteNames();
        const items: SiteQuickPickItem[] = recent.map((site: string): SiteQuickPickItem => {
            const name = names[site];
            const item: SiteQuickPickItem = {
                label: site === current ? `$(check) ${site}` : site,
                description: name ?? '',
                site,
            };
            return item;
        });
        items.push({
            label: '$(edit) 输入其他子站代号…',
            description: '支持代号或完整链接，例如 arknights',
            custom: true,
        });
        const picked = await vscode.window.showQuickPick<SiteQuickPickItem>(items, {
            title: '切换 BWiki 子站',
            placeHolder: '选择或输入要编辑的 BWiki 子站',
            matchOnDescription: true,
        });
        if (picked === undefined) {
            return;
        }
        let site: string | undefined = picked.site;
        if (picked.custom) {
            const input = await vscode.window.showInputBox({
                ignoreFocusOut: true,
                title: '切换 BWiki 子站',
                prompt: '输入 BWiki 子站代号，或粘贴该子站的任意页面链接',
                placeHolder: 'arknights',
                validateInput: (value: string): string | undefined =>
                    normalizeSiteCode(value) === undefined ? '无法识别子站代号。' : undefined,
            });
            if (input === undefined) {
                return;
            }
            site = normalizeSiteCode(input);
        }
        if (site === undefined) {
            return;
        }
        await this.switchSite(site, true);
    }

    public log(message: string): void {
        this.output.appendLine(`[${new Date().toISOString()}] ${message}`);
    }

    public showLog(): void {
        this.output.show(true);
    }

    public dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        for (const disposable of this.disposables) {
            disposable.dispose();
        }
        this.disposables.length = 0;
        if (currentSession === this) {
            currentSession = undefined;
        }
    }

    private createClient(location: BWikiSiteLocation): BWikiApiClient {
        const urls = buildSiteUrls(location);
        const generation = this.generation;
        return new BWikiApiClient({
            apiUrl: urls.apiUrl,
            articleBase: urls.articleBase,
            site: location.site,
            sessdata: this.sessdata,
            requestIntervalMs: getRequestIntervalMs(),
            onSessdataRefreshed: (value: string): void => {
                if (this.generation !== generation || this.sessdata === undefined) {
                    return;
                }
                this.sessdata = value;
                void this.context.secrets.store(SECRET_KEY, value);
                this.log('SESSDATA was refreshed by BWiki and has been persisted.');
            },
        });
    }

    private safeCurrentLocation(): BWikiSiteLocation {
        try {
            return getCurrentSiteLocation();
        } catch {
            return resolveSiteLocation({ site: getConfiguredSite() });
        }
    }

    private rebuildClient(): void {
        this.generation += 1;
        this.location = this.safeCurrentLocation();
        this.client = this.createClient(this.location);
    }

    private async promptForLogin(reason: string): Promise<boolean> {
        const mode = getAutoLoginMode();
        this.log(`Login prompt (${mode}): ${reason}`);
        if (mode === 'Never') {
            vscode.window.showWarningMessage(`${reason} 当前设置不会自动提示登录。`);
            return false;
        }
        if (mode === 'Ask me') {
            const choice = await vscode.window.showWarningMessage(reason, '登录 BWiki', '取消');
            if (choice !== '登录 BWiki') {
                return false;
            }
        }
        const selected = await vscode.window.showQuickPick<LoginMethodItem>([
            {
                label: '$(device-camera) 扫码登录',
                description: '使用哔哩哔哩 App 扫描二维码',
                method: 'qr',
            },
            {
                label: '$(key) 粘贴 SESSDATA',
                description: '手动粘贴 Cookie 值',
                method: 'sessdata',
            },
        ], {
            title: 'BWiki 登录',
            placeHolder: reason,
        });
        if (selected === undefined) {
            return false;
        }
        return selected.method === 'qr' ? this.loginWithQr(true) : this.login(true);
    }

    private markExpired(reason: string, manual: boolean, notify: boolean): void {
        this.state = 'expired';
        this.user = undefined;
        this.lastError = reason;
        this.updateStatusBar();
        this.log(`Session expired: ${reason}`);
        if (manual) {
            void this.promptForLogin(reason);
            return;
        }
        if (!notify) {
            return;
        }
        const now = Date.now();
        if (now - this.lastExpiredNoticeAt > 60 * 60 * 1000) {
            this.lastExpiredNoticeAt = now;
            void vscode.window.showWarningMessage(`BWiki 登录已失效：${reason}`, '重新登录').then((choice: string | undefined) => {
                if (choice === '重新登录') {
                    void this.login(true);
                }
            });
        }
    }

    private reportLoginError(error: unknown): void {
        this.lastError = error instanceof Error ? error.message : String(error);
        this.log(`Login failed: ${this.lastError}`);
        if (error instanceof BWikiBlockedError) {
            vscode.window.showWarningMessage(error.message);
        } else if (error instanceof BWikiError) {
            this.showError(error.message);
        } else {
            this.showError(`BWiki 登录失败：${this.lastError}`);
        }
    }

    private showError(message: string): void {
        vscode.window.showErrorMessage(message);
    }

    private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
        if (this.switching) {
            return;
        }
        const siteChanged = event.affectsConfiguration('bwiki.site');
        const endpointChanged = event.affectsConfiguration('bwiki.host')
            || event.affectsConfiguration('bwiki.transferProtocol');
        const networkChanged = endpointChanged
            || event.affectsConfiguration('bwiki.requestIntervalMs');
        if (siteChanged || networkChanged) {
            this.rebuildClient();
            this.updateStatusBar();
            if (siteChanged || endpointChanged) {
                this.log(`Configuration changed: site="${this.location.site}".`);
                void this.restartLsp();
            }
        }
        if (event.affectsConfiguration('bwiki.wikiparser.enable')) {
            void this.restartLsp();
        }
    }

    private async restartLsp(): Promise<void> {
        try {
            await vscode.commands.executeCommand('bwiki.restartLsp');
        } catch (error) {
            this.log(`Could not restart WikiParser LSP: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private updateStatusBar(): void {
        if (this.disposed) {
            return;
        }
        if (!this.pageInfoSite) {
            this.statusBar.hide();
            return;
        }
        const userLabel = this.state === 'authenticated' && this.user !== undefined
            ? `$(account) ${this.user.name}`
            : this.state === 'expired'
                ? '$(warning) 登录已失效'
                : this.state === 'unknown'
                    ? (this.lastError === undefined ? '$(clock) 待校验' : '$(warning) 校验失败')
                    : '$(person) 未登录';
        this.statusBar.text = `$(globe) ${this.location.site} ${userLabel}`;
        const siteInfo = this.siteInfoCache.get(this.location.site);
        const tooltip = new vscode.MarkdownString();
        tooltip.isTrusted = false;
        tooltip.appendMarkdown(`**BWiki 子站：** \`${this.location.site}\`\n\n`);
        if (siteInfo !== undefined) {
            tooltip.appendMarkdown(`**站点名称：** ${siteInfo.sitename}\n\n`);
        }
        tooltip.appendMarkdown(`**API：** ${buildSiteUrls(this.location).apiUrl}\n\n`);
        tooltip.appendMarkdown(`**账号：** ${this.state === 'authenticated' && this.user !== undefined
            ? `${this.user.name}（ID ${this.user.id}）`
            : this.state === 'expired' ? '登录已失效' : '未登录'}\n\n`);
        tooltip.appendMarkdown('**会话校验：** 仅在需要登录的操作或手动校验时进行\n\n');
        tooltip.appendMarkdown(`**上次校验：** ${this.lastCheckedAt === undefined ? '尚未校验' : new Date(this.lastCheckedAt).toLocaleString()}\n\n`);
        if (this.lastError !== undefined) {
            tooltip.appendMarkdown(`**最近错误：** ${this.lastError}\n\n`);
        }
        tooltip.appendMarkdown('_点击打开 BWiki 菜单_');
        this.statusBar.tooltip = tooltip;
        this.statusBar.backgroundColor = this.state === 'expired'
            ? new vscode.ThemeColor('statusBarItem.warningBackground')
            : undefined;
        this.statusBar.show();
    }

    private emitChange(): void {
        if (this.disposed) {
            return;
        }
        this.changeEmitter.fire(this.snapshot);
    }

    /**
     * Shows the status bar item and editor-title preview button only when the
     * active Wikitext document has a PAGE_INFO block with a valid `site`.
     */
    private refreshPageInfoContext(force = false): void {
        const editor = vscode.window.activeTextEditor;
        const hasSite = editor !== undefined
            && extractPageInfoSite(editor.document.getText()) !== undefined;
        if (!force && hasSite === this.pageInfoSite) {
            return;
        }
        this.pageInfoSite = hasSite;
        void vscode.commands.executeCommand('setContext', 'bwiki.pageInfoSite', hasSite);
        this.updateStatusBar();
    }

    private recentSites(): string[] {
        const stored = this.context.globalState.get<unknown>(RECENT_SITES_KEY, []);
        const list = Array.isArray(stored) ? stored : [];
        const result: string[] = [];
        for (const site of list) {
            if (typeof site !== 'string') {
                continue;
            }
            const normalized = normalizeSiteCode(site);
            if (normalized !== undefined && result.indexOf(normalized) < 0) {
                result.push(normalized);
            }
        }
        if (result.indexOf(this.location.site) < 0) {
            result.unshift(this.location.site);
        }
        return result.slice(0, MAX_RECENT_SITES);
    }

    private rememberRecentSite(site: string): void {
        const next = [site];
        for (const item of this.recentSites()) {
            if (item !== site && next.length < MAX_RECENT_SITES) {
                next.push(item);
            }
        }
        void this.context.globalState.update(RECENT_SITES_KEY, next);
    }

    private siteNames(): Record<string, string> {
        const stored = this.context.globalState.get<unknown>(SITE_NAMES_KEY, {});
        if (typeof stored === 'object' && stored !== null && !Array.isArray(stored)) {
            return stored as Record<string, string>;
        }
        return {};
    }

    private async rememberSiteName(site: string, name: string): Promise<void> {
        if (!name) {
            return;
        }
        const names = this.siteNames();
        names[site] = name;
        await this.context.globalState.update(SITE_NAMES_KEY, names);
    }
}

let currentSession: BWikiSession | undefined;

export function initBWikiSession(context: vscode.ExtensionContext): BWikiSession {
    if (currentSession === undefined) {
        currentSession = new BWikiSession(context);
        context.subscriptions.push(currentSession);
    }
    return currentSession;
}

export function getBWikiSession(): BWikiSession {
    if (currentSession === undefined) {
        throw new Error('BWiki session has not been initialized.');
    }
    return currentSession;
}

export function tryGetBWikiSession(): BWikiSession | undefined {
    return currentSession;
}
