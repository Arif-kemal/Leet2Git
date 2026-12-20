# Silent GitHub authorization spike

The production direction remains OAuth with PKCE and a minimal stateless Cloudflare Worker. This development probe asks whether Chrome can obtain a fresh expiring GitHub App user token from the browser's GitHub session. It uses the existing local backend and the same authorization URL, state, PKCE, callback validation, exchange, and `GET /user` verification as **Connect GitHub**.

The probe runs only when clicked in an unpacked extension. It passes `interactive: false` and uses Chrome's default page-load behavior. Chrome can return an immediate callback without showing a window. A loaded sign-in, consent, or account picker page can end the attempt. GitHub documents an account picker for multiple signed-in accounts and a `prompt=select_account` option to force it. The probe sends the existing documented OAuth parameters. [Chrome Identity API](https://developer.chrome.com/docs/extensions/reference/api/identity#type-WebAuthFlowDetails), [GitHub App user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app#using-the-web-application-flow-to-generate-a-user-access-token)

The expected identity is the numeric GitHub user ID entered for the run. The probe reports the verified identity on a match, discards the token, and leaves session storage and the synchronization queue alone. A mismatch produces a generic error with no account details. A successful exchange can still issue an expiring token on GitHub. An unsuccessful Chrome navigation has a generic result because the probe cannot reliably tell sign-in, consent, account selection, and load failures apart. [Opt-in session restoration](AUTHENTICATION.md#automatic-github-session-restoration)

## Observations

- **Native Chrome 158.0.8127.36, live GitHub.** In a disposable, signed-out profile, the configured local backend started the flow and Chrome stopped it with no sign-in window or saved extension session.
- **Native Chrome with a controlled provider.** A local HTTP redirect completed non-interactively. A local page that finished loading without a redirect was rejected. Neither case created a window. Injecting a connection refusal for the backend start request produced the backend-unavailable result with no window or saved session.
- **Project owner's live Chrome checks.** Silent authorization succeeded with an existing GitHub browser session and after restarting Chrome. The probe rejected an incorrect expected account ID, left the extension disconnected when run without an extension session, and handled backend unavailability. Signed-out, explicit disconnect, and synchronization regression checks for Phase 3.6.2 remain pending.
- **Mocked Chrome and GitHub.** Tests exercised the immediate callback for an already authorized account, empty storage, explicit disconnect, sign-in and consent requirements, account selection, mismatched identity, callback integrity, backend failure, and queue isolation. The earlier disposable automation lost access to the unpacked extension on relaunch. Chrome documents that a restart clears `storage.session`. [Chrome storage areas](https://developer.chrome.com/docs/extensions/reference/api/storage#storage-areas)

Treat silent authorization as best-effort recovery when GitHub can immediately redirect. Account selection and consent can require an explicit connection. [Manual restoration checks](AUTHENTICATION.md#test-automatic-restoration-in-chrome)

The Phase 3.6.1 review preserved the probe and its session and queue checks. It still shares one outstanding local backend attempt with other development authorizations. Worker-local serialization protects one running profile, and a second profile can supersede its pending attempt. Test serially and retry the probe explicitly if an attempt is superseded. [Token lifecycle review](TOKEN-LIFECYCLE.md#silent-authorization-and-manual-chrome-checks)

## Manual Chrome checks

1. Use a separate Chrome profile and the development GitHub App. Follow the [local backend setup](AUTHENTICATION.md#start-the-backend), load the checkout unpacked in `chrome://extensions`, and verify that the App callback and backend match the displayed extension ID. Leave **Automatically restore GitHub session** unchecked for the probe checks. Keep the synchronization queue empty or pause it before testing with an existing queue. Run one authorization at a time against the local backend.
2. In a normal GitHub tab, look up each test account at `https://api.github.com/users/LOGIN`. Copy only the numeric `id`. In the Leet2Git popup, open **Developer tools** and expand **Silent authorization test**, enter the account's **Expected GitHub user ID**, and click **Test silent authorization**. For every case, record the status and whether a login window opened. The probe should leave the connection and queue in their previous states. [GitHub user endpoint](https://docs.github.com/en/rest/users/users#get-a-user)
3. To confirm that the session is empty without displaying credential values, use **Inspect views → service worker** on `chrome://extensions` and evaluate the expression below. Close DevTools before the restart check.

```js
Boolean((await chrome.storage.session.get("githubSession")).githubSession)
```

| Condition | Steps | What to check |
| --- | --- | --- |
| Signed in and already authorized | Sign into one GitHub account in the test profile. Use **Connect GitHub** once if needed to authorize the development App. Run the probe with that user's ID. | Record whether GitHub returns silently or Chrome stops. An existing extension session stays active. |
| Chrome restart with empty session | With GitHub still signed in and the App authorized, use Chrome's **Exit** command, then reopen the same profile. Check that the popup says **GitHub not connected** and the storage expression returns `false`. Run the probe. | Record whether the original GitHub browser session can complete authorization. On success, the extension stays disconnected and the storage expression still returns `false`. |
| Signed out | Sign out of every GitHub account in the test profile. Visit `https://github.com/login` and confirm the sign-in form is shown. Run the probe with the prior account's ID. | Chrome stops without opening a login window. |
| App not authorized | Sign into a test account that has never authorized the development App. Confirm under **GitHub Settings → Applications → Authorized GitHub Apps** that the App is absent. Run the probe for that account. | Record the outcome without granting access. |
| Interaction required | With the extension disconnected, use the preceding unapproved account to run the probe first. Then explicitly click **Connect GitHub** to confirm that GitHub presents consent. Cancel the interactive attempt before approving. | The probe ends without a window. Only the separate **Connect GitHub** click opens the consent flow. |
| Multiple GitHub accounts | Sign into two GitHub accounts in the same profile using **Switch account → Add account**. Enter the intended account's ID and run the probe. | Record whether Chrome stops or GitHub returns an account. The probe requires a verified match to report success. |
| Returned account differs | In a profile where the first case succeeds, leave that GitHub account signed in and enter a different test account's numeric ID. Run the probe again. | The popup shows **GitHub account mismatch. Please verify your account and try again.** If the first case cannot complete silently, use the mocked mismatch test. |
| Backend unavailable | Stop the backend you started with Ctrl+C, run the probe, then restart the backend. | The popup reports that the local backend did not respond. Chrome opens no authorization window. |
| Explicit disconnect | With an active extension session, click **Disconnect locally**, then close and reopen the popup. Confirm it stays disconnected. Click the probe manually and check the main connection status again. | Opening the popup starts no authorization. Even a successful probe leaves the extension disconnected. |

Run the focused tests with `node --test --test-isolation=none tests/github-auth.test.mjs tests/auth-server.test.mjs tests/github-sample-sync.test.mjs`.
