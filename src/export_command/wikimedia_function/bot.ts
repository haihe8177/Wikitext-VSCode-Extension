/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Rowe Wilson Frederisk Holme. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { BWikiApiClient } from '../../bwiki/api';
import { getBWikiSession } from '../../bwiki/session';

export function loginFactory() {
    return async function login(): Promise<void> {
        await getBWikiSession().login(true);
    };
}

export function loginQrFactory() {
    return async function loginQr(): Promise<void> {
        await getBWikiSession().loginWithQr(true);
    };
}

export function logoutFactory() {
    return async function logout(): Promise<void> {
        await getBWikiSession().logout();
    };
}

/**
 * A client for the current sub-site. It may be anonymous, which is enough for
 * reading and previewing pages.
 */
export async function getDefaultBot(): Promise<BWikiApiClient> {
    return getBWikiSession().getClient();
}

/**
 * A client with a verified login. Prompts for SESSDATA according to the
 * `bwiki.autoLogin` setting and returns `undefined` when the user declines or
 * the session cannot be verified.
 */
export async function getLoggedInBot(): Promise<BWikiApiClient | undefined> {
    return getBWikiSession().getAuthenticatedClient();
}

/** Marks the cached BWiki session as expired after a failed authenticated call. */
export function invalidateSession(reason?: string): void {
    try {
        getBWikiSession().invalidateSession(reason);
    } catch {
        // The session is not initialized (for example in a unit test); ignore.
    }
}

/**
 * Switches to the sub-site recorded in metadata or a URI. Unlike the
 * interactive command, this does not ask for confirmation; the explicit site
 * is treated as the user's intent.
 */
export async function switchToSite(site: string): Promise<boolean> {
    const client = await getBWikiSession().openSite(site);
    return client !== undefined;
}
