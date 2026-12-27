/*---------------------------------------------------------------------------------------------
 *  Copyright (c) haihe8177. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * QR-code sign-in for BWiki through the Bilibili passport service.
 *
 * The passport endpoint is hosted on `passport.biligame.com`, so a successful
 * scan returns the SESSDATA cookie used by the BWiki farm directly.
 */

import { BWikiError, BWIKI_USER_AGENT, FetchLike, ResponseLike } from './api';
import { extractSessdata } from './site';

export const BWIKI_PASSPORT_ORIGIN = 'https://passport.biligame.com';
const QR_LOGIN_SOURCE = 'main-fe-header';

export interface BWikiQrCode {
    url: string;
    qrcodeKey: string;
}

export type BWikiQrPollStatus = 'waiting' | 'scanned' | 'expired' | 'success' | 'error';

export interface BWikiQrPollResult {
    status: BWikiQrPollStatus;
    message: string;
    sessdata?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function readString(value: unknown, key: string): string {
    if (!isRecord(value)) {
        return '';
    }
    const child = value[key];
    return typeof child === 'string' ? child : '';
}

function defaultFetch(): FetchLike {
    const implementation = (globalThis as unknown as { fetch?: FetchLike }).fetch;
    if (typeof implementation !== 'function') {
        throw new BWikiError('当前运行环境不支持 fetch，无法使用 BWiki 扫码登录。');
    }
    return implementation;
}

function passportHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    headers['User-Agent'] = BWIKI_USER_AGENT;
    headers['Accept'] = 'application/json, text/plain, */*';
    headers['Accept-Language'] = 'zh-CN,zh;q=0.9,en;q=0.6';
    headers['Referer'] = 'https://wiki.biligame.com/';
    headers['Origin'] = 'https://wiki.biligame.com';
    return headers;
}

async function readPassportJson(response: ResponseLike, action: string): Promise<Record<string, unknown>> {
    const text = await response.text();
    if (!response.ok) {
        throw new BWikiError(`BWiki 扫码登录服务返回 HTTP ${response.status}（${action}）。`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new BWikiError(`BWiki 扫码登录服务返回了无法识别的数据（${action}）。`);
    }
    if (!isRecord(parsed)) {
        throw new BWikiError(`BWiki 扫码登录服务返回了无法识别的数据（${action}）。`);
    }
    const code = Number(parsed['code']);
    if (code !== 0) {
        const message = readString(parsed, 'message') || '未知错误';
        throw new BWikiError(`BWiki 扫码登录失败：${message}（${code}）。`);
    }
    return parsed;
}

/** Requests a fresh QR code. The user scans the returned URL with the bilibili app. */
export async function generateBWikiQrCode(
    fetchImpl: FetchLike = defaultFetch(),
    passportOrigin: string = BWIKI_PASSPORT_ORIGIN,
): Promise<BWikiQrCode> {
    const response = await fetchImpl(
        `${passportOrigin}/x/passport-login/web/qrcode/generate`,
        { method: 'GET', headers: passportHeaders(), redirect: 'follow' },
    );
    const payload = await readPassportJson(response, 'generate');
    const data = payload['data'];
    const url = readString(data, 'url');
    const qrcodeKey = readString(data, 'qrcode_key');
    if (!url || !qrcodeKey) {
        throw new BWikiError('BWiki 扫码登录服务没有返回有效的二维码。');
    }
    return { url, qrcodeKey };
}

function sessdataFromSetCookies(response: ResponseLike): string | undefined {
    const headers = response.headers;
    let setCookies: string[] = [];
    if (typeof headers.getSetCookie === 'function') {
        try {
            setCookies = headers.getSetCookie();
        } catch {
            setCookies = [];
        }
    }
    for (const raw of setCookies) {
        const value = extractSessdata(raw);
        if (value !== undefined) {
            return value;
        }
    }
    if (setCookies.length === 0) {
        const combined = headers.get('set-cookie');
        if (combined) {
            return extractSessdata(combined);
        }
    }
    return undefined;
}

function sessdataFromCallbackUrl(callbackUrl: string): string | undefined {
    const match = /[?&]SESSDATA=([^&#]+)/i.exec(callbackUrl);
    return match === null ? undefined : extractSessdata(`SESSDATA=${match[1]}`);
}

/** Polls one step of the QR login; callers repeat this until success/expiry. */
export async function pollBWikiQrCode(
    qrcodeKey: string,
    fetchImpl: FetchLike = defaultFetch(),
    passportOrigin: string = BWIKI_PASSPORT_ORIGIN,
): Promise<BWikiQrPollResult> {
    const query = `qrcode_key=${encodeURIComponent(qrcodeKey)}&source=${QR_LOGIN_SOURCE}`;
    const response = await fetchImpl(
        `${passportOrigin}/x/passport-login/web/qrcode/poll?${query}`,
        { method: 'GET', headers: passportHeaders(), redirect: 'follow' },
    );
    const payload = await readPassportJson(response, 'poll');
    const data = payload['data'];
    const statusCode = Number(isRecord(data) ? data['code'] : NaN);
    switch (statusCode) {
        case 0: {
            const sessdata = sessdataFromSetCookies(response)
                ?? sessdataFromCallbackUrl(readString(data, 'url'));
            if (!sessdata) {
                return {
                    status: 'error',
                    message: '扫码成功，但登录服务没有返回 SESSDATA，请重试。',
                };
            }
            return { status: 'success', message: '扫码登录成功。', sessdata };
        }
        case 86101:
            return { status: 'waiting', message: '请使用哔哩哔哩 App 扫描二维码。' };
        case 86090:
            return { status: 'scanned', message: '已扫码，请在手机上确认登录。' };
        case 86038:
            return { status: 'expired', message: '二维码已失效，请重新运行登录。' };
        default: {
            const message = readString(data, 'message') || '未知登录状态';
            return { status: 'error', message: `扫码登录失败：${message}。` };
        }
    }
}
