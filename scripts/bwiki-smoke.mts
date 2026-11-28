/**
 * Standalone smoke test for the BWiki core (no VS Code required).
 *
 * Run with:
 *   yarn test:bwiki
 *
 * Set BWIKI_SMOKE_OFFLINE=1 to only run the pure URL/parsing checks.
 * Set BWIKI_SESSDATA=... to additionally verify an authenticated session.
 */

import assert from 'node:assert/strict';
import { BWikiApiClient } from '../src/bwiki/api.ts';
import {
    buildPageUrl,
    buildSiteUrls,
    extractSessdata,
    inferSiteFromUri,
    normalizeSiteCode,
    resolveSiteLocation,
} from '../src/bwiki/site.ts';

function checkParsing(): void {
    assert.equal(normalizeSiteCode('arknights'), 'arknights');
    assert.equal(normalizeSiteCode('  Arknights/  '), 'arknights');
    assert.equal(normalizeSiteCode('/genshin/'), 'genshin');
    assert.equal(normalizeSiteCode('https://wiki.biligame.com/tools/'), 'tools');
    assert.equal(normalizeSiteCode('wiki.biligame.com/skyrim/wiki/Main_Page'), 'skyrim');
    assert.equal(normalizeSiteCode('https://wiki.biligame.com/tools/Special:RecentChanges'), 'tools');
    assert.equal(normalizeSiteCode('api.php'), undefined);
    assert.equal(normalizeSiteCode('bad site'), undefined);
    assert.equal(normalizeSiteCode(''), undefined);

    const location = resolveSiteLocation({ site: 'tools' });
    assert.deepEqual(buildSiteUrls(location), {
        apiUrl: 'https://wiki.biligame.com/tools/api.php',
        articleBase: 'https://wiki.biligame.com/tools/',
    });
    assert.equal(
        buildPageUrl(location, 'MediaWiki:Common.css'),
        'https://wiki.biligame.com/tools/MediaWiki:Common.css',
    );

    assert.equal(extractSessdata('abc%2Cdef'), 'abc%2Cdef');
    assert.equal(extractSessdata('SESSDATA=abc%2Cdef'), 'abc%2Cdef');
    assert.equal(extractSessdata('Cookie: SESSDATA=abc%2Cdef; bili_jct=xyz'), 'abc%2Cdef');
    assert.equal(extractSessdata('SESSDATA=abc; other=1'), 'abc');
    assert.equal(extractSessdata('bad value'), undefined);
    assert.equal(extractSessdata(''), undefined);

    assert.equal(inferSiteFromUri({ APIPath: '/arknights/api.php' }), 'arknights');
    assert.equal(inferSiteFromUri({ SiteHost: 'wiki.biligame.com', APIPath: '/genshin/api.php' }), 'genshin');
    assert.equal(inferSiteFromUri({ SiteHost: 'wiki.biligame.com/tools' }), 'tools');
    assert.equal(inferSiteFromUri({ PageURL: 'https://wiki.biligame.com/skyrim/首页' }), 'skyrim');
    assert.equal(inferSiteFromUri({ SiteHost: 'en.wikipedia.org', APIPath: '/w/api.php' }), undefined);
    console.log('Parsing checks passed.');
}

async function checkLiveApi(): Promise<void> {
    const location = resolveSiteLocation({ site: 'tools' });
    const urls = buildSiteUrls(location);
    const client = new BWikiApiClient({
        apiUrl: urls.apiUrl,
        articleBase: urls.articleBase,
        site: location.site,
        requestIntervalMs: 1200,
        timeoutMs: 30000,
    });

    const siteInfo = await client.getSiteInfo();
    assert.ok(siteInfo.sitename.length > 0, 'siteinfo.sitename should not be empty');
    assert.match(siteInfo.generator, /^MediaWiki /);
    console.log(`Live siteinfo: "${siteInfo.sitename}" (${siteInfo.generator}).`);

    const user = await client.getUserInfo(true);
    assert.equal(typeof user.id, 'number');
    if (user.anonymous) {
        await assert.rejects(client.assertUser(), /SESSDATA/);
        await assert.rejects(client.getCsrfToken(), /SESSDATA/);
        console.log('Anonymous request verified; assertUser and getCsrfToken correctly reject.');
    } else {
        console.log(`Authenticated session verified as "${user.name}" (id=${user.id}).`);
    }

    const parsed = await client.request({
        action: 'parse',
        text: 'BWiki smoke test',
        prop: 'text',
        contentmodel: 'wikitext',
        pst: 'why_not',
        disableeditsection: 'yes',
    }, { method: 'POST' });
    const parsedText = parsed?.parse?.text?.['*'] ?? '';
    assert.ok(parsedText.includes('BWiki smoke test'), 'POST parse should return the rendered text');
    console.log('POST form-encoded request verified.');

    const pageData = await client.request({
        action: 'query',
        prop: 'revisions',
        rvprop: 'content|ids',
        rvslots: '*',
        titles: '首页',
        redirects: 'true',
    }, { method: 'GET' });
    const pages = pageData?.query?.pages ?? {};
    assert.ok(Object.keys(pages).length > 0, 'pull-page query should return a page entry');
    console.log('Pull-page query verified.');

    const sessdata = process.env['BWIKI_SESSDATA'];
    if (sessdata) {
        const authenticated = new BWikiApiClient({
            apiUrl: urls.apiUrl,
            articleBase: urls.articleBase,
            site: location.site,
            sessdata,
            requestIntervalMs: 1200,
            timeoutMs: 30000,
        });
        const current = await authenticated.assertUser();
        console.log(`BWIKI_SESSDATA is valid for "${current.name}" (id=${current.id}).`);
    }
}

async function main(): Promise<void> {
    checkParsing();
    if (process.env['BWIKI_SMOKE_OFFLINE'] === '1') {
        console.log('Skipped live checks (BWIKI_SMOKE_OFFLINE=1).');
        return;
    }
    await checkLiveApi();
    console.log('BWiki smoke test passed.');
}

main().catch((error: unknown): void => {
    console.error(error);
    process.exitCode = 1;
});
