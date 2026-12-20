# SessionKeeper

SessionKeeper is a personal Chrome and Microsoft Edge extension. It sends periodic, read-only requests to MyCalStateLA and GET on separate schedules. Both switches start off.

![SessionKeeper popup showing both sites switched off](docs/popup.png)

## Install

1. Open [Chrome's extension manager](chrome://extensions/) or [Edge's extension manager](edge://extensions/). You may need to enter the address in the browser's address bar.
2. Turn on **Developer mode** and choose **Load unpacked**.
3. Select the `extension` folder in this project. If you have the release ZIP, extract it first and select the folder containing `manifest.json`.
4. Pin SessionKeeper to the toolbar. Sign in to MyCalStateLA and open GET as usual in that same browser profile. Complete any required verification yourself.
5. Open SessionKeeper and turn on the sites you want. Each switch sends a request immediately. Use the menu below each site to choose 2, 5, 10 or 15 minutes. The default is 5 minutes.

There are no build steps or external dependencies to install. Use a current version of [Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) or [Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading). The extension cannot use a login from the desktop app's built-in browser or another browser profile.

## How it works

A Manifest V3 service worker uses one [browser alarm](https://developer.chrome.com/docs/extensions/reference/api/alarms) per enabled site. The switches and intervals persist across browser restarts. Closing a tab or the popup leaves the schedule running. Sleep, a closed browser or a suspended device can delay a request. Turning a switch off cancels its alarm and aborts any pending request. **Turning off SessionKeeper does not sign you out.** Switch it off and sign out of the sites when you finish, especially on a shared computer.

| Site | Request | Expected response |
| --- | --- | --- |
| MyCalStateLA | A [SharePoint REST](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/complete-basic-operations-using-sharepoint-rest-endpoints) request for the web ID at `/sites/MyCalStateLA/_api/web?$select=Id` | JSON containing a site ID |
| GET | The PeopleSoft homepage at `/psc/CLAPRD/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL?` | HTML with recognizable PeopleSoft markers |

The toolbar number counts enabled sites. An exclamation mark means a request needs attention. Open the popup to see which site had a problem.

- **Sent** shows when the site last returned a recognized response. Hover for the full date and time.
- **Retry scheduled** means a network error, 15-second timeout or server error occurred. The next scheduled attempt will run automatically.
- **Off with a warning** means the site redirected, asked for sign-in, rejected the request, rate-limited it or returned an unrecognized page. Open the site, make sure you're signed in and turn the switch back on. The extension never follows sign-in redirects.

### Verify the effect on an actual session

Start with a signed-in homepage and no unsaved work. Check that the timestamp advances twice while the popup is closed. Leave the tab idle past the normal timeout, then try a read-only action that requires sign-in. Check each site separately.

A successful response only confirms that the request worked. [PeopleSoft can run a JavaScript inactivity timer independently of the server's HTTP timeout](https://docs.oracle.com/en/applications/peoplesoft/peopletools/8.63/portal-technology/configuring-portal-security.html). GET can still sign out an open page even while the extension receives successful responses. Microsoft 365 and the university can also enforce reauthentication. Save work regularly. Use this only on systems where you are authorized to keep a session active.

## Permissions and privacy

The only allowed hosts are `csula.sharepoint.com` and `cmsweb.calstatela.edu`. The browser sends the current profile's permitted cookies with each HTTPS request. Browser privacy settings or site policies can prevent this. The extension has no cookie-reading, tab, browsing history or script-injection permissions. It never enters credentials, simulates clicks, reloads an open form or handles MFA.

The extension inspects the response in memory, then discards it. Only the enabled flags, intervals, last result codes and timestamps go into local extension storage. There is no analytics service or remote configuration.

## Development

- Run `npm test` with Node.js 20 or newer to test response recognition, permissions, scheduling, cancellation, restart recovery and error handling. The tests use simulated browser APIs and responses.
- Run `npm run package` with the `zip` command installed to test and build a fresh archive in `dist/`.
- After editing, reload the unpacked extension from the browser's extensions page.
- To add a site, register its fixed URL and response check in `extension/sites.js`, allow its exact origin in the manifest's host permissions and connection policy, add an icon in `extension/popup.html` and cover the new responses in the tests. The popup generates one control group for each registered site.
