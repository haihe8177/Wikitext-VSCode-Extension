/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// You can import and use all API from the 'vscode' module
// as well as import your extension to test it
// import * as vscode from 'vscode';
import * as assert from 'assert';

// import * as myExtension from '../extension';

// suite('Extension TestSuite', () => {
//     vscode.window.showInformationMessage('Start all tests.');

//     test('Sample Test', () => {
//         assert.strictEqual(-1, [1, 2, 3].indexOf(5));
//         assert.strictEqual(-1, [1, 2, 3].indexOf(0));
//     });
// });


import { alterNativeValues } from '../../export_command/wikimedia_function/args';
suite('WikimediaFunction Args TestSuite', () => {
    test('AlterNativeValues Test', () => {

        // Arrange
        // meta
        const first = "first", second = "second", third = "third", alt = "|";

        // Act
        const firstSecond = alterNativeValues(first, second);
        const undUndThird = alterNativeValues(undefined, undefined, third);

        // Assert
        assert.strictEqual(firstSecond, first + alt + second);
        assert.strictEqual(undUndThird, third);
    });
});

import { getContentInfo } from '../../export_command/wikimedia_function/page';
suite('WikimediaFunction Core TestSuite', () => {
    test('GetContentInfo Test', () => {

        // Arrange
        // meta
        const pageTitle = "Some String";
        const content = "Content here";
        // test set
        const hasStr = `<%--  [PAGE_INFO] PageTitle=  #${pageTitle}#
        pageID = #1#
        [END_PAGE_INFO]
        --%>\r${content}`;
        const noStr = content;
        const mutiStr = `<%-- [PAGE_INFO]
        Comment=#Please do not remove this struct. It's record contains some important informations of edit. This struct will be removed automatically after you push edits.#
        site=#arknights#
        PageTitle=#User:Rowe Wilson Frederisk Holme#
        PageID=#6364830#
        RevisionID=#60746059#
        ContentModel=#wikitext#
        ContentFormat=#text/x-wiki#
        [END_PAGE_INFO] --%>
        {{Soft redirect|User:Роу Уилсон Фредериск Холм}}
        <!--{{produceEncouragement|count=1}}-->{{patrol}}`;
        const jsonStr = `/*<%-- [PAGE_INFO]
        Comment=#Please do not remove this struct.#
        PageTitle=#MediaWiki:Test.json#
        PageID=#123#
        RevisionID=#456#
        ContentModel=#json#
        ContentFormat=#application/json#
        [END_PAGE_INFO] --%>*/
        {"foo": "bar"}`;

        // Act
        const hasInfo = getContentInfo(hasStr);
        const noInfo = getContentInfo(noStr);
        const mutiInfo = getContentInfo(mutiStr);
        const jsonInfo = getContentInfo(jsonStr);

        // Assert
        // hasInfo
        assert.strictEqual(hasInfo.content, content, "hasInfo content failed");
        assert.deepStrictEqual(hasInfo.info, {
            site: undefined,
            pageTitle: pageTitle,
            pageID: "1",
            revisionID: undefined,
            contentFormat: undefined,
            contentModel: undefined
        }, "hasInfo info failed");
        // noInfo
        assert.strictEqual(noInfo.content, content, "noInfo content failed");
        assert.deepStrictEqual(noInfo.info, undefined, "noInfo info failed");
        // mutiInfo
        assert.notStrictEqual(mutiInfo.info, undefined, "mutiInfo info failed");
        assert.strictEqual(mutiInfo.info?.site, "arknights", "mutiInfo site failed");
        // jsonInfo
        assert.strictEqual(jsonInfo.content, `{"foo": "bar"}`, "jsonInfo content failed");
        assert.strictEqual(jsonInfo.info?.contentModel, "json", "jsonInfo contentModel failed");
        assert.strictEqual(jsonInfo.info?.contentFormat, "application/json", "jsonInfo contentFormat failed");
    });
});

import { parseArgs } from '../../export_command/uri_function/uri';
suite('URIFunction URI TestSuite', () => {
    test('Parse Test', () => {

        // Arrange
        // meta
        const arg1 = "arg1", arg2 = "arg2", bare = "string";
        // test sets
        const singleStr = `${arg1}=1`;
        const mutiStr = `${arg1}=1&${arg2}=2`;
        const bareStr = bare;
        const mutiWithBareStr = `${arg1}=1&${bare}`;

        // Act
        const singlePar = parseArgs(singleStr);
        const mutiPar = parseArgs(mutiStr);
        const barePar = parseArgs(bareStr);
        const mutiWithBarePar = parseArgs(mutiWithBareStr);

        // Assert
        // singlePar
        assert.strictEqual(singlePar[arg1], "1");
        // mutiPar
        assert.strictEqual(mutiPar[arg1], "1");
        assert.strictEqual(mutiPar[arg2], "2");
        // barePar
        assert.strictEqual(barePar[bare], "");
        // muti&barePar
        assert.strictEqual(mutiWithBarePar[arg1], "1");
        assert.strictEqual(mutiWithBarePar[bare], "");
    });
});

import { getReplacedString } from '../../export_command/cite_function/web';
suite('CiteFunction Web TestSuite', () => {
    test('GetReplacedString Test', () => {

        // Arrange
        // meta data
        const tagName = "title";
        const tagBegin = `<!${tagName}>`;
        const tagEnd = `</!${tagName}>`;
        const argStr = `{$${tagName}}`;
        const content = "some string here";
        const title = "TITLE";
        const noTitle = undefined;
        // test set
        const onlyContentStr = content + content;
        const onlyTagStr = tagBegin + content + tagEnd + content;
        const onlyArgStr = content + argStr + content;
        const bothInStr = tagBegin + content + argStr + content + tagEnd;
        const bothOutStr = tagBegin + content + tagEnd + content + argStr;

        //Act
        // title = "TITLE"
        const tOnlyContentStr = getReplacedString(onlyContentStr, tagName, title);
        const tOnlyTagStr = getReplacedString(onlyTagStr, tagName, title);
        const tOnlyArgStr = getReplacedString(onlyArgStr, tagName, title);
        const tBothInStr = getReplacedString(bothInStr, tagName, title);
        const tBothOutStr = getReplacedString(bothOutStr, tagName, title);
        // noTitle = undefined
        const nOnlyContentStr = getReplacedString(onlyContentStr, tagName, noTitle);
        const nOnlyTagStr = getReplacedString(onlyTagStr, tagName, noTitle);
        const nOnlyArgStr = getReplacedString(onlyArgStr, tagName, noTitle);
        const nBothInStr = getReplacedString(bothInStr, tagName, noTitle);
        const nBothOutStr = getReplacedString(bothOutStr, tagName, noTitle);

        // Assert
        // title
        assert.strictEqual(tOnlyContentStr, content + content, "title only content failed");
        assert.strictEqual(tOnlyTagStr, content + content, "title only tag failed");
        assert.strictEqual(tOnlyArgStr, content + title + content, "title only arg failed");
        assert.strictEqual(tBothInStr, content + title + content, "title both in failed");
        assert.strictEqual(tBothOutStr, content + content + title, "title both out failed");
        // notitle
        assert.strictEqual(nOnlyContentStr, content + content, "no only content failed");
        assert.strictEqual(nOnlyTagStr, content, "no only tag failed");
        assert.strictEqual(nOnlyArgStr, content + content, "no only arg failed");
        assert.strictEqual(nBothInStr, "", "no both in falid");
        assert.strictEqual(nBothOutStr, content, "no both out failed");
    });
});

import {
    BWikiApiClient,
    BWikiApiError,
    BWikiBlockedError,
    BWikiSessionExpiredError,
    ResponseLike,
} from '../../bwiki/api';
import { buildSiteUrls, extractSessdata, inferSiteFromUri, normalizeSiteCode, resolveSiteLocation } from '../../bwiki/site';
import { parseLegacyUri } from '../../bwiki/legacyUri';
import { extractPageInfoSite } from '../../bwiki/pageInfo';
import { generateBWikiQrCode, pollBWikiQrCode } from '../../bwiki/qrLogin';

function fakeResponse(status: number, body: unknown): ResponseLike {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: {
            get: (): string | null => null,
            getSetCookie: (): string[] => [],
        },
        text: async (): Promise<string> => typeof body === 'string' ? body : JSON.stringify(body),
    };
}

function fakeClient(body: unknown, status = 200): BWikiApiClient {
    return new BWikiApiClient({
        apiUrl: 'https://wiki.biligame.com/tools/api.php',
        articleBase: 'https://wiki.biligame.com/tools/',
        site: 'tools',
        requestIntervalMs: 0,
        sleepImpl: async (): Promise<void> => undefined,
        fetchImpl: async (): Promise<ResponseLike> => fakeResponse(status, body),
    });
}

suite('BWiki Site TestSuite', () => {
    test('Normalize and build site URLs', () => {
        assert.strictEqual(normalizeSiteCode('Arknights'), 'arknights');
        assert.strictEqual(normalizeSiteCode('/genshin/'), 'genshin');
        assert.strictEqual(normalizeSiteCode('https://wiki.biligame.com/tools/'), 'tools');
        assert.strictEqual(normalizeSiteCode('api.php'), undefined);
        assert.strictEqual(normalizeSiteCode('bad site'), undefined);

        const location = resolveSiteLocation({ site: 'tools' });
        assert.deepStrictEqual(buildSiteUrls(location), {
            apiUrl: 'https://wiki.biligame.com/tools/api.php',
            articleBase: 'https://wiki.biligame.com/tools/',
        });
    });

    test('Extract SESSDATA', () => {
        assert.strictEqual(extractSessdata('abc%2Cdef'), 'abc%2Cdef');
        assert.strictEqual(extractSessdata('SESSDATA=abc%2Cdef'), 'abc%2Cdef');
        assert.strictEqual(extractSessdata('Cookie: SESSDATA=abc%2Cdef; bili_jct=xyz'), 'abc%2Cdef');
        assert.strictEqual(extractSessdata('bad value'), undefined);
    });

    /* eslint-disable @typescript-eslint/naming-convention -- URI parameter names are fixed by the gadget. */
    test('Infer a site from gadget URI parameters', () => {
        assert.strictEqual(inferSiteFromUri({ APIPath: '/arknights/api.php' }), 'arknights');
        assert.strictEqual(inferSiteFromUri({ SiteHost: 'wiki.biligame.com/arknights' }), 'arknights');
        assert.strictEqual(inferSiteFromUri({
            SiteHost: 'wiki.biligame.com',
            APIPath: '/genshin/api.php',
        }), 'genshin');
        assert.strictEqual(inferSiteFromUri({ PageURL: 'https://wiki.biligame.com/tools/首页' }), 'tools');
        assert.strictEqual(inferSiteFromUri({ ArticlePath: '/skyrim/' }), 'skyrim');
        assert.strictEqual(inferSiteFromUri({ SiteHost: 'en.wikipedia.org', APIPath: '/w/api.php' }), undefined);
    });
    /* eslint-enable @typescript-eslint/naming-convention */
});

suite('BWiki PageInfo Context TestSuite', () => {
    test('Only reports a valid PAGE_INFO site', () => {
        assert.strictEqual(
            extractPageInfoSite('<%-- [PAGE_INFO]\n    site = #sky#\n[END_PAGE_INFO] --%>'),
            'sky',
        );
        assert.strictEqual(
            extractPageInfoSite('<%-- [PAGE_INFO]\n    site = #bad site#\n[END_PAGE_INFO] --%>'),
            undefined,
        );
        assert.strictEqual(extractPageInfoSite('no page info here'), undefined);
    });
});

suite('BWiki QR Login TestSuite', () => {
    function qrResponse(body: unknown, setCookies: string[] = []): ResponseLike {
        return {
            ok: true,
            status: 200,
            headers: {
                get: (name: string): string | null =>
                    name.toLowerCase() === 'set-cookie' ? setCookies.join(', ') : null,
                getSetCookie: (): string[] => setCookies,
            },
            text: async (): Promise<string> => JSON.stringify(body),
        };
    }

    test('Creates a QR code and reads the passport key', async () => {
        const qr = await generateBWikiQrCode(async () => qrResponse({
            code: 0,
            data: {
                url: 'https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=key',
                qrcode_key: 'key',
            },
        }));
        assert.strictEqual(qr.qrcodeKey, 'key');
        assert.ok(qr.url.includes('qrcode_key=key'));
    });

    test('Reads SESSDATA from the QR success response', async () => {
        const result = await pollBWikiQrCode('key', async () => qrResponse({
            code: 0,
            data: { code: 0, url: '' },
        }, ['SESSDATA=abc%2Cdef; Path=/; Domain=.biligame.com']));
        assert.strictEqual(result.status, 'success');
        assert.strictEqual(result.sessdata, 'abc%2Cdef');
    });

    test('Reports waiting and expired QR states', async () => {
        const waiting = await pollBWikiQrCode('key', async () => qrResponse({
            code: 0,
            data: { code: 86101, message: '未扫码' },
        }));
        assert.strictEqual(waiting.status, 'waiting');

        const expired = await pollBWikiQrCode('key', async () => qrResponse({
            code: 0,
            data: { code: 86038, message: '二维码已失效' },
        }));
        assert.strictEqual(expired.status, 'expired');
    });
});

suite('BWiki Legacy URI TestSuite', () => {    test('Only accepts BWiki legacy Wikitext URIs', () => {
        const edit = parseLegacyUri('vscode://rowewilsonfrederiskholme.wikitext/PullPage?Title=首页&Site=arknights');
        assert.notStrictEqual(edit, undefined);
        assert.strictEqual(edit?.action, 'edit');
        assert.strictEqual(edit?.site, 'arknights');
        assert.strictEqual(decodeURIComponent(edit?.query ?? ''), 'Title=首页&Site=arknights');

        const view = parseLegacyUri(
            'vscode-insiders://rowewilsonfrederiskholme.wikitext/ViewPage?Page=首页'
            + '&SiteHost=wiki.biligame.com&APIPath=/tools/api.php',
        );
        assert.strictEqual(view?.action, 'view');
        assert.strictEqual(view?.site, 'tools');

        assert.strictEqual(parseLegacyUri('vscode://rowewilsonfrederiskholme.wikitext/PullPage?Title=Foo'), undefined);
        assert.strictEqual(parseLegacyUri(
            'vscode://rowewilsonfrederiskholme.wikitext/PullPage?Title=Foo'
            + '&SiteHost=en.wikipedia.org&APIPath=/w/api.php',
        ), undefined);
        assert.strictEqual(parseLegacyUri('vscode://someone.else/PullPage?Site=tools'), undefined);
        assert.strictEqual(parseLegacyUri('vscode://rowewilsonfrederiskholme.wikitext/Unknown?Site=tools'), undefined);
    });
});

suite('BWiki API Client TestSuite', () => {    test('Detects an EdgeOne block', async () => {
        const client = fakeClient('<html>challenge</html>', 567);
        await assert.rejects(client.request({ action: 'query' }), BWikiBlockedError);
    });

    test('Surfaces MediaWiki errors', async () => {
        const client = fakeClient({ error: { code: 'badtoken', info: 'Invalid CSRF token.' } });
        await assert.rejects(client.request({ action: 'query' }), (error: unknown): boolean =>
            error instanceof BWikiApiError && error.code === 'badtoken');
    });

    test('Rejects an anonymous user for writes', async () => {
        const client = fakeClient({ query: { userinfo: { id: 0, name: '1.2.3.4', anon: '' } } });
        await assert.rejects(client.assertUser(), BWikiSessionExpiredError);
    });

    test('Rejects an anonymous CSRF token', async () => {
        const client = fakeClient({ query: { tokens: { csrftoken: '+\\' } } });
        await assert.rejects(client.getCsrfToken(), BWikiSessionExpiredError);
    });

    test('Reads an authenticated CSRF token', async () => {
        const client = fakeClient({ query: { tokens: { csrftoken: 'abc+\\' } } });
        assert.strictEqual(await client.getCsrfToken(), 'abc+\\');
    });

    test('Posts form-encoded data', async () => {
        let captured: RequestInit | undefined;
        const client = new BWikiApiClient({
            apiUrl: 'https://wiki.biligame.com/tools/api.php',
            requestIntervalMs: 0,
            sleepImpl: async (): Promise<void> => undefined,
            fetchImpl: async (_url: string, init?: RequestInit): Promise<ResponseLike> => {
                captured = init;
                return fakeResponse(200, { edit: { result: 'Success' } });
            },
        });
        await client.request({ action: 'edit', assert: 'user' }, { method: 'POST' });
        const headers = captured?.headers as Record<string, string> | undefined;
        assert.strictEqual(headers?.['Content-Type'], 'application/x-www-form-urlencoded');
        assert.match(String(captured?.body), /action=edit/);
        assert.match(String(captured?.body), /assert=user/);
    });

    test('Reads siteinfo', async () => {
        const client = fakeClient({
            query: {
                general: {
                    sitename: 'ToolsWIKI_BWIKI',
                    generator: 'MediaWiki 1.37.0',
                    articlepath: '/tools/$1',
                    scriptpath: '/tools',
                    server: 'https://wiki.biligame.com',
                },
            },
        });
        const info = await client.getSiteInfo();
        assert.strictEqual(info.sitename, 'ToolsWIKI_BWIKI');
        assert.strictEqual(info.generator, 'MediaWiki 1.37.0');
    });
});

import * as vscode from 'vscode';
suite('BWiki Extension Activation TestSuite', () => {
    test('Activates and registers the bwiki commands', async () => {
        const extension = vscode.extensions.getExtension('haihe8177.bwiki-wikitext');
        assert.ok(extension, 'The BWiki extension should be discoverable.');
        await extension.activate();
        assert.strictEqual(extension.isActive, true);

        const commands = await vscode.commands.getCommands(true);
        assert.ok(commands.includes('bwiki.switchWiki'));
        assert.ok(commands.includes('bwiki.statusMenu'));
        assert.ok(commands.includes('bwiki.restartLsp'));
    });
});
