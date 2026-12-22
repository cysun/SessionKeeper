# SessionKeeper

SessionKeeper is a personal Chrome and Microsoft Edge extension. It keeps MyCalStateLA active with a scheduled background request and refreshes an open GET page after inactivity. Both sites start off and default to five minutes.

## Install or update

1. Open [Chrome's extension manager](chrome://extensions/) or [Edge's extension manager](edge://extensions/). You may need to enter the address in the browser's address bar.
2. Turn on **Developer mode** and choose **Load unpacked**. Select the `extension` folder in this project. If you have the release ZIP, extract it first and select the folder containing `manifest.json`.
3. For an update, replace the files in the folder you loaded and click **Reload** on SessionKeeper's card. Save your work and reopen any GET tabs so the new page script loads.
4. Pin SessionKeeper to the toolbar. Sign in to the sites as usual in that browser profile and complete any required verification yourself.
5. Open SessionKeeper, choose the intervals and turn on the sites you want.

Version 0.1.5 changes any saved two-minute interval to five minutes for either site. If you previously used background requests for GET, its switch starts off so you can decide when to allow page reloads. Updating removes the old GET activity log.

## GET

Open Faculty Center, choose **After 5 min idle**, **After 10 min idle** or **After 15 min idle**, and turn on **GET**. Leave the GET tab open.

- The first refresh waits for a full idle interval. Typing, editing a field, clicking, moving the pointer, scrolling, using touch or returning to the tab restarts the timer. Activity in same-origin frames such as Faculty Center counts too.
- At the five-minute setting, an edit at 4:59 moves the earliest refresh to 9:59. **Unsaved edits can be lost** after that interval. Reading without interacting counts as idle time.
- When several GET component tabs are open, activity in any of them delays the refresh. Only the most recently used one refreshes. Other tabs can still expire independently.
- The extension checks the selected tab again just before navigating. It reopens the current outer page URL with its query parameters, dropping any fragment and avoiding form resubmission. GET may return to a different view. Once the new page loads, a new idle interval begins.

This targets PeopleSoft component pages under `/psc/CLAPRD/EMPLOYEE/SA/c/` and `/psp/CLAPRD/EMPLOYEE/SA/c/` ending in `.GBL`. It skips sign-in forms and URLs containing `cmd` or `ICAction`.

The popup shows the time of the last refresh request. **No GET tab** means no matching open tab was found at the last check. **Refresh paused** means a page was loading or could not be checked. The extension tries again automatically. If the status persists, save your work and reopen the GET tabs.

## MyCalStateLA

Choose **Every 5 min**, **Every 10 min** or **Every 15 min**. The extension sends a [SharePoint REST](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/complete-basic-operations-using-sharepoint-rest-endpoints) request to `/sites/MyCalStateLA/_api/web?$select=Id` when you enable the portal, then at the selected interval. Requests continue with the portal tab closed.

- **Sent** shows when the portal last returned a recognized response containing a site ID. Hover for the full date and time.
- **Retry scheduled** means a network error, 15-second timeout or server error occurred. The next scheduled attempt will run automatically.
- **Off with a warning** means the portal redirected, asked for sign-in, rejected the request, rate-limited it or returned an unrecognized page. Open the site, make sure you're signed in and turn the switch back on. Background requests never follow sign-in redirects.

## Schedules and privacy

A Manifest V3 service worker uses one [browser alarm](https://developer.chrome.com/docs/extensions/reference/api/alarms) per enabled site. Settings persist across browser restarts. Closing the popup leaves the schedules running. The toolbar number counts enabled sites. An exclamation mark means a portal request needs attention.

Browser scheduling, a closed browser or a suspended device can delay a check. Either site can still require you to sign in again. **Turning off SessionKeeper does not sign you out.** Switch it off and sign out of the sites when you finish, especially on a shared computer.

The only allowed hosts are `csula.sharepoint.com` and `cmsweb.calstatela.edu`. The extension uses its GET host permission to [find open GET tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs). An isolated content script tracks interaction times in memory without collecting keystrokes or form values. SessionKeeper stores only settings, current status and the most recent request time for each site locally. It never saves page text, URLs or cookies, enters credentials or handles MFA.

## Development

There are no build steps or external dependencies to install.

- Run `npm test` with Node.js 20 or newer to test scheduling, settings upgrades, permissions, portal responses, idle timing, iframe activity, multi-tab selection, cancellation and restart recovery. The tests use simulated browser APIs and responses.
- Run `npm run package` with the `zip` command installed to test and build a fresh archive in `dist/`.
- After editing, reload the unpacked extension from the browser's extensions page and reopen GET tabs.
