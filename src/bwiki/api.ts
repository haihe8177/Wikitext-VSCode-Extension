/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * A small MediaWiki Action API client tailored to BWiki (wiki.biligame.com).
 *
 * BWiki authenticates with the bilibili `SESSDATA` cookie instead of the
 * regular `action=login` flow, and it is protected by Tencent EdgeOne. This
 * client therefore:
 *
 * - attaches the `SESSDATA` cookie (plus any cookies handed back by the wiki)
 *   to every request;
 * - serializes requests and keeps a configurable minimum interval between them;
 * - recognizes EdgeOne block responses (HTTP 567/514) and enters a cooldown
 *   instead of hammering the farm;
 * - validates the session with `meta=userinfo` and uses `assert=user` so an
 *   expired cookie can never silently turn a write into an anonymous edit.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<ResponseLike>;

export interface ResponseLike {
    readonly ok: boolean;
    readonly status: number;
    readonly headers: {
        get(name: string): string | null;
        getSetCookie?(): string[];
    };
    text(): Promise<string>;
}

export type BWikiRequestMethod = 'GET' | 'POST';

export interface BWikiRequestOptions {
    method?: BWikiRequestMethod;
}

export type BWikiParamValue = string | number | boolean | undefined;
export type BWikiParams = Record<string, BWikiParamValue>;

export interface BWikiUserInfo {
    id: number;
    name: string;
    groups: string[];
    anonymous: boolean;
}

export interface BWikiSiteInfo {
    code: string;
    sitename: string;
    generator: string;
    articlePath: string;
    scriptPath: string;
    server: string;
}

export interface BWikiClientOptions {
    apiUrl: string;
    articleBase?: string;
    site?: string;
    sessdata?: string;
    /** Minimum time between two requests, in milliseconds. */
    requestIntervalMs?: number;
    /** Per-request timeout, in milliseconds. */
    timeoutMs?: number;
    userAgent?: string;
    fetchImpl?: FetchLike;
    sleepImpl?: (milliseconds: number) => Promise<void>;
    nowImpl?: () => number;
    /** Called when the wiki rotates the SESSDATA cookie. */
    onSessdataRefreshed?: (value: string) => void;
}

export const BWIKI_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WikitextForBWiki/0.1.1';

export const BWIKI_DEFAULT_REQUEST_INTERVAL_MS = 1000;
export const BWIKI_DEFAULT_TIMEOUT_MS = 30000;
export const BWIKI_BLOCK_COOLDOWN_MS = 60000;

export class BWikiError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = 'BWikiError';
    }
}

/** An error returned by the MediaWiki API itself (`{ "error": { ... } }`). */
export class BWikiApiError extends BWikiError {
    public readonly code: string;
    public readonly info: string;
    public readonly errorResponse = true;
    public readonly data: unknown;

    public constructor(code: string, info: string, data?: unknown) {
        super(`${code}: ${info}`);
        this.name = 'BWikiApiError';
        this.code = code;
        this.info = info;
        this.data = data;
    }
}

/** The `SESSDATA` cookie is missing, expired, or no longer recognized. */
export class BWikiSessionExpiredError extends BWikiError {
    public constructor(message = 'SESSDATA 未登录或已失效，请重新登录 BWiki。') {
        super(message);
        this.name = 'BWikiSessionExpiredError';
    }
}

/** EdgeOne or another gateway blocked the request. */
export class BWikiBlockedError extends BWikiError {
    public readonly retryAfterMs: number;
    public readonly status: number;

    public constructor(message: string, retryAfterMs: number, status = 0) {
        super(message);
        this.name = 'BWikiBlockedError';
        this.retryAfterMs = retryAfterMs;
        this.status = status;
    }
}

/** A non-2xx HTTP response that is not a known mediawiki/EdgeOne response. */
export class BWikiHttpError extends BWikiError {
    public readonly status: number;

    public constructor(status: number, message: string) {
        super(message);
        this.name = 'BWikiHttpError';
        this.status = status;
    }
}

export function isBWikiApiError(error: unknown): error is BWikiApiError {
    return error instanceof BWikiApiError;
}

export function isBWikiSessionExpiredError(error: unknown): error is BWikiSessionExpiredError {
    return error instanceof BWikiSessionExpiredError;
}

export function isBWikiBlockedError(error: unknown): error is BWikiBlockedError {
    return error instanceof BWikiBlockedError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function readRecord(value: unknown, key: string): Record<string, unknown> | undefined {
    if (!isRecord(value)) {
        return undefined;
    }
    const child = value[key];
    return isRecord(child) ? child : undefined;
}

function readString(value: unknown, key: string): string {
    if (!isRecord(value)) {
        return '';
    }
    const child = value[key];
    return typeof child === 'string' ? child : '';
}

function defaultSleep(milliseconds: number): Promise<void> {
    return new Promise<void>((resolve: () => void): void => {
        setTimeout(resolve, milliseconds);
    });
}

function defaultFetch(url: string, init?: RequestInit): Promise<ResponseLike> {
    const implementation = (globalThis as unknown as { fetch?: FetchLike }).fetch;
    if (typeof implementation !== 'function') {
        return Promise.reject(new BWikiError('当前运行环境不支持 fetch，无法访问 BWiki API。'));
    }
    return implementation(url, init);
}

export class BWikiApiClient {
    private readonly apiUrl: string;
    private readonly articleBase: string | undefined;
    private readonly site: string | undefined;
    private readonly requestIntervalMs: number;
    private readonly timeoutMs: number;
    private readonly userAgent: string;
    private readonly fetchImpl: FetchLike;
    private readonly sleepImpl: (milliseconds: number) => Promise<void>;
    private readonly nowImpl: () => number;
    private readonly onSessdataRefreshed: ((value: string) => void) | undefined;

    private sessdata: string | undefined;
    private readonly responseCookies = new Map<string, string>();
    private csrfToken: string | undefined;
    private userInfo: BWikiUserInfo | undefined;
    private userInfoAt = 0;
    private siteInfo: BWikiSiteInfo | undefined;
    private queue: Promise<unknown> = Promise.resolve();
    private lastRequestAt = 0;
    private blockedUntil = 0;

    public constructor(options: BWikiClientOptions) {
        this.apiUrl = options.apiUrl;
        this.articleBase = options.articleBase;
        this.site = options.site;
        this.sessdata = options.sessdata;
        this.requestIntervalMs = Math.max(0, options.requestIntervalMs ?? BWIKI_DEFAULT_REQUEST_INTERVAL_MS);
        this.timeoutMs = Math.max(1000, options.timeoutMs ?? BWIKI_DEFAULT_TIMEOUT_MS);
        this.userAgent = options.userAgent ?? BWIKI_USER_AGENT;
        this.fetchImpl = options.fetchImpl ?? defaultFetch;
        this.sleepImpl = options.sleepImpl ?? defaultSleep;
        this.nowImpl = options.nowImpl ?? ((): number => Date.now());
        this.onSessdataRefreshed = options.onSessdataRefreshed;
    }

    public get siteCode(): string | undefined {
        return this.site;
    }

    public get hasSessdata(): boolean {
        return this.sessdata !== undefined && this.sessdata.length > 0;
    }

    public setSessdata(value: string | undefined): void {
        this.sessdata = value;
        this.csrfToken = undefined;
        this.userInfo = undefined;
        this.userInfoAt = 0;
        this.responseCookies.clear();
    }

    /** Forgets all cached authentication data. */
    public clearSessionState(): void {
        this.csrfToken = undefined;
        this.userInfo = undefined;
        this.userInfoAt = 0;
        this.responseCookies.clear();
    }

    /**
     * Executes an Action API request. Requests are serialized, so a response
     * always arrives before the next request is sent.
     */
    public request(params: BWikiParams, options: BWikiRequestOptions = {}): Promise<unknown> {
        const task = this.queue.then((): Promise<unknown> => this.performRequest(params, options));
        this.queue = task.then((): undefined => undefined, (): undefined => undefined);
        return task;
    }

    public async getSiteInfo(force = false): Promise<BWikiSiteInfo> {
        if (!force && this.siteInfo !== undefined) {
            return this.siteInfo;
        }
        const data = await this.request({
            action: 'query',
            meta: 'siteinfo',
            siprop: 'general',
        }, { method: 'GET' });
        const general = readRecord(readRecord(data, 'query'), 'general');
        if (general === undefined) {
            throw new BWikiError('BWiki API 返回了无法识别的 siteinfo 数据。');
        }
        const info: BWikiSiteInfo = {
            code: this.site ?? '',
            sitename: readString(general, 'sitename'),
            generator: readString(general, 'generator'),
            articlePath: readString(general, 'articlepath'),
            scriptPath: readString(general, 'scriptpath'),
            server: readString(general, 'server'),
        };
        this.siteInfo = info;
        return info;
    }

    /**
     * Returns the current user. BWiki answers anonymous requests normally, so
     * callers that need an authenticated user must use {@link assertUser}.
     */
    public async getUserInfo(force = false): Promise<BWikiUserInfo> {
        const cacheLifetime = 30000;
        if (!force && this.userInfo !== undefined && this.nowImpl() - this.userInfoAt < cacheLifetime) {
            return this.userInfo;
        }
        const data = await this.request({
            action: 'query',
            meta: 'userinfo',
            uiprop: 'groups',
        }, { method: 'GET' });
        const raw = readRecord(readRecord(data, 'query'), 'userinfo');
        if (raw === undefined) {
            throw new BWikiError('BWiki API 返回了无法识别的 userinfo 数据。');
        }
        const rawId = raw['id'];
        const id = typeof rawId === 'number' ? rawId : Number(rawId);
        const anonymous = raw['anon'] !== undefined || !Number.isFinite(id) || id <= 0;
        const rawGroups = raw['groups'];
        const groups = Array.isArray(rawGroups)
            ? rawGroups.map((group: unknown): string => String(group))
            : [];
        const info: BWikiUserInfo = {
            id: anonymous ? 0 : id,
            name: String(raw['name'] ?? ''),
            groups,
            anonymous,
        };
        this.userInfo = info;
        this.userInfoAt = this.nowImpl();
        return info;
    }

    /**
     * @throws {BWikiSessionExpiredError} when the session is anonymous.
     */
    public async assertUser(): Promise<BWikiUserInfo> {
        const user = await this.getUserInfo(true);
        if (user.anonymous) {
            throw new BWikiSessionExpiredError();
        }
        return user;
    }

    /**
     * @throws {BWikiSessionExpiredError} when the wiki hands back an anonymous
     * CSRF token (`+\`), which means the cookie is no longer valid.
     */
    public async getCsrfToken(force = false): Promise<string> {
        if (!force && this.csrfToken !== undefined) {
            return this.csrfToken;
        }
        const data = await this.request({
            action: 'query',
            meta: 'tokens',
            type: 'csrf',
        }, { method: 'GET' });
        const tokens = readRecord(readRecord(data, 'query'), 'tokens');
        const raw = tokens?.['csrftoken'];
        const token = typeof raw === 'string' ? raw : '';
        if (!token || token === '+\\') {
            throw new BWikiSessionExpiredError();
        }
        this.csrfToken = token;
        return token;
    }

    private async performRequest(params: BWikiParams, options: BWikiRequestOptions): Promise<unknown> {
        const method = options.method ?? 'POST';
        const now = this.nowImpl();
        if (now < this.blockedUntil) {
            const remaining = this.blockedUntil - now;
            throw new BWikiBlockedError(
                `BWiki 风控冷却中，请等待 ${Math.ceil(remaining / 1000)} 秒后重试。`,
                remaining,
            );
        }
        const wait = this.lastRequestAt + this.requestIntervalMs - now;
        if (wait > 0) {
            await this.sleepImpl(wait);
        }
        this.lastRequestAt = this.nowImpl();

        const body = new URLSearchParams();
        const keys = Object.keys(params);
        for (const key of keys) {
            const value = params[key];
            if (value !== undefined && value !== '') {
                body.set(key, String(value));
            }
        }
        body.set('format', 'json');

        let url = this.apiUrl;
        const init: RequestInit = {
            method,
            headers: this.buildHeaders(method),
            redirect: 'follow',
        };
        if (method === 'GET') {
            const urlObject = new URL(this.apiUrl);
            body.forEach((value: string, key: string): void => {
                urlObject.searchParams.set(key, value);
            });
            url = urlObject.toString();
        } else {
            init.body = body.toString();
        }

        const controller = new AbortController();
        init.signal = controller.signal;
        const timer = setTimeout((): void => controller.abort(), this.timeoutMs);
        let response: ResponseLike;
        try {
            response = await this.fetchImpl(url, init);
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                throw new BWikiError(`访问 BWiki API 超时（${this.timeoutMs} ms）。`);
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
        this.collectCookies(response);
        return this.parseResponse(response);
    }

    private buildHeaders(method: BWikiRequestMethod): Record<string, string> {
        const headers: Record<string, string> = {};
        headers['User-Agent'] = this.userAgent;
        headers['Accept'] = 'application/json, text/plain, */*';
        headers['Accept-Language'] = 'zh-CN,zh;q=0.9,en;q=0.6';
        if (method === 'POST') {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
        const cookie = this.cookieHeader();
        if (cookie) {
            headers['Cookie'] = cookie;
        }
        if (this.articleBase !== undefined) {
            headers['Referer'] = this.articleBase;
            if (method === 'POST') {
                try {
                    headers['Origin'] = new URL(this.articleBase).origin;
                } catch {
                    // Ignore a malformed article base; the API URL is still usable.
                }
            }
        }
        return headers;
    }

    private cookieHeader(): string {
        const parts: string[] = [];
        if (this.sessdata !== undefined && this.sessdata.length > 0) {
            parts.push(`SESSDATA=${this.sessdata}`);
        }
        this.responseCookies.forEach((value: string, name: string): void => {
            if (name.toLowerCase() !== 'sessdata') {
                parts.push(`${name}=${value}`);
            }
        });
        return parts.join('; ');
    }

    private collectCookies(response: ResponseLike): void {
        if (typeof response.headers.getSetCookie !== 'function') {
            return;
        }
        let setCookies: string[];
        try {
            setCookies = response.headers.getSetCookie();
        } catch {
            // Browsers may refuse to expose Set-Cookie to scripts; SESSDATA
            // alone is enough for the web build.
            return;
        }
        for (const raw of setCookies) {
            const separator = raw.indexOf(';');
            const pair = separator >= 0 ? raw.slice(0, separator) : raw;
            const equals = pair.indexOf('=');
            if (equals <= 0) {
                continue;
            }
            const name = pair.slice(0, equals).trim();
            const value = pair.slice(equals + 1).trim();
            if (!name) {
                continue;
            }
            if (name.toLowerCase() === 'sessdata') {
                // The farm occasionally rotates the login cookie. Keep using
                // the freshest value and let the session persist it. Ignore a
                // deletion cookie so a server-side logout cannot overwrite the
                // stored secret with a sentinel value.
                const lowerRaw = raw.toLowerCase();
                const expired = lowerRaw.indexOf('max-age=0') >= 0
                    || lowerRaw.indexOf('expires=thu, 01 jan 1970') >= 0;
                if (value && !expired && value.toLowerCase() !== 'deleted' && value !== this.sessdata) {
                    this.sessdata = value;
                    this.csrfToken = undefined;
                    this.onSessdataRefreshed?.(value);
                }
                continue;
            }
            if (value) {
                this.responseCookies.set(name, value);
            } else {
                this.responseCookies.delete(name);
            }
        }
    }

    private parseResponse(response: ResponseLike): unknown {
        const status = response.status;
        if (status === 567 || status === 514) {
            this.block(status);
            throw this.blockedError(status);
        }
        if (status === 429) {
            this.block(30000);
            throw new BWikiBlockedError('BWiki 返回了 HTTP 429（请求过于频繁），已进入冷却。', 30000, status);
        }
        return response.text().then((text: string): unknown => {
            if (!response.ok) {
                throw new BWikiHttpError(status, `BWiki API 返回 HTTP ${status}。`);
            }
            let data: unknown;
            try {
                data = JSON.parse(text);
            } catch {
                // EdgeOne sometimes serves an HTML challenge with status 200.
                this.block(BWIKI_BLOCK_COOLDOWN_MS);
                throw this.blockedError(status);
            }
            const apiError = readRecord(data, 'error');
            if (apiError !== undefined) {
                const code = readString(apiError, 'code');
                const info = readString(apiError, 'info');
                throw new BWikiApiError(code || 'unknown', info || 'BWiki API 返回了未知错误。', data);
            }
            return data;
        });
    }

    private block(milliseconds: number): void {
        this.blockedUntil = Math.max(this.blockedUntil, this.nowImpl() + milliseconds);
    }

    private blockedError(status: number): BWikiBlockedError {
        const site = this.site === undefined ? '' : `/${this.site}/`;
        return new BWikiBlockedError(
            `BWiki 的风控系统拦截了请求（HTTP ${status || 'challenge'}）。`
            + `请稍等片刻后重试，或先在浏览器中打开 https://wiki.biligame.com${site} 完成验证。`,
            Math.max(0, this.blockedUntil - this.nowImpl()),
            status,
        );
    }
}
