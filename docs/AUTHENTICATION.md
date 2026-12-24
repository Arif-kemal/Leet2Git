# GitHub authentication

The pilot uses the hosted [Cloudflare Worker](#test-the-cloudflare-worker) with one registered extension ID. You can sign in with that installation without running a local server.

## Local development

For your own unpacked copy, replace `https://leet2git-auth.thequ07.workers.dev/*` with `http://127.0.0.1/*` in `manifest.json`. Keep the GitHub API permission and reload the extension. Keep this change local.

Use Chrome 116 or later and Node.js 24 or later. The backend listens on `127.0.0.1:43127` and uses the Client ID and Client Secret for the Leet2Git Sync GitHub App.

## Start the backend

Create a private environment file outside the checkout and extension directory.

```bash
mkdir -p "$HOME/.config/leet2git"
chmod 700 "$HOME/.config/leet2git"
(umask 077 && touch "$HOME/.config/leet2git/auth.env")
chmod 600 "$HOME/.config/leet2git/auth.env"
```

Fill in the two App values privately in `auth.env`. Use this origin and callback for the registered unpacked extension ID.

```dotenv
LEET2GIT_GITHUB_CLIENT_ID=<GitHub-App-client-ID>
LEET2GIT_GITHUB_CLIENT_SECRET=<GitHub-App-client-secret>
LEET2GIT_EXTENSION_ORIGIN=chrome-extension://hamhceamabkgdojnmceepkgndakhehkg
LEET2GIT_REDIRECT_URI=https://hamhceamabkgdojnmceepkgndakhehkg.chromiumapp.org/github
```

From the repository root, start the backend in the foreground. Stop it with Ctrl+C when finished.

```bash
node --env-file="$HOME/.config/leet2git/auth.env" dev/auth-server.mjs
```

If the backend says the loopback address is already in use, use the existing Leet2Git backend or stop the process occupying that port before starting another one.

The authorization request uses `offline_access` to ask for an expiring GitHub App user token. The local backend validates both tokens and both expirations, returns the expiring access token to the extension, and discards the refresh token. Keep the environment file private and outside any extension package. [GitHub App user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) · [Token lifecycle and Chrome regression checks](TOKEN-LIFECYCLE.md)

## Test in Chrome

1. Open `chrome://extensions`, enable **Developer mode**, and use **Load unpacked** to select the repository root. Use **Reload** if this checkout is already loaded.
2. Compare the displayed extension ID with `hamhceamabkgdojnmceepkgndakhehkg`. If it differs, use the unpacked installation with the registered ID or register the new exact `https://<id>.chromiumapp.org/github` callback for the development App, then update both backend settings.
3. Open the popup, choose **Connect GitHub**, and cancel the GitHub window. Reopen the popup if Chrome closed it when showing the window. Verify that you can retry.
4. Choose **Connect GitHub** again and authorize Leet2Git Sync on GitHub as the maintainer. Reopen the popup and verify that it shows **GitHub connected as** followed by your GitHub username. The extension verifies identity with `GET /user`. Use `Arif-kemal/Leet2Git-Test` for authentication and repository selection testing.
5. Close the popup and any worker DevTools, let the worker go idle, and reopen the popup. Confirm that the username survives worker suspension. Then choose **Disconnect locally** and confirm that the popup stays disconnected after reopening.
6. Stop the local backend and try **Connect GitHub**. Verify that the popup points you to the backend. Restart it and retry.

See the [silent authorization design note and Chrome checks](SILENT-AUTHENTICATION.md) for the unpacked-only probe, its observations, and the account-based tests.

## Automatic GitHub session restoration

After connecting interactively, you can turn on **Automatically restore GitHub session** in the popup. The setting starts off and applies to the last interactively verified GitHub account. If the session is missing or expired, opening the popup or starting a manual capture or capture session with **Alt+G** can trigger one silent OAuth attempt. These actions share the same attempt limit. Background observations never start sign-in. It validates OAuth state, the exact callback, PKCE S256, and token expiration. Before saving the token or waking the queue, it verifies the account with GitHub's `GET /user` and compares its numeric ID with the saved account. A different returned account produces a generic error. Chrome runs this flow without opening a login window. [Chrome Identity API](https://developer.chrome.com/docs/extensions/reference/api/identity#type-WebAuthFlowDetails)

Trusted `chrome.storage.local` holds `githubSessionRestoration` with the numeric `accountId` and the boolean `enabled`. Trusted `chrome.storage.session` holds the expiring access token and verified profile in `githubSession`, plus a single bounded attempt marker in `githubSessionRestorationAttempt`. The worker marks an attempt before starting OAuth and retains the marker through failure and worker suspension. A fresh interactive connection re-arms restoration. Chrome clears session storage when the browser restarts, which allows a new attempt when the durable opt-in still exists. Tokens, authorization codes, PKCE verifiers, and client secrets stay out of extension local and sync storage. [Chrome storage areas](https://developer.chrome.com/docs/extensions/reference/api/storage#storage-areas)

**Disconnect locally** removes the temporary credentials and clears the opt-in before confirming success. A pending silent result is discarded. A failed storage operation shows a disconnect error with a retry option. If the local opt-in could not be cleared, it can still apply after a full Chrome restart. Repository selections, queued submissions, learning notes, statistics, and pending Git reference update records are preserved. Signing in interactively as a different GitHub user starts that user's preference off. GitHub manages remote revocation separately under **Settings → Applications → Authorized GitHub Apps**. [GitHub guidance on reviewing authorized Apps](https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps)

Restoration depends on the GitHub browser session, the App's authorization and account selection state, and GitHub and Chrome's handling of silent redirects. It offers best-effort recovery within those limits. If it stops, choose **Connect GitHub** to sign in explicitly. This phase uses the local backend and performs no token refresh. An already usable extension session follows the existing identity verification and cache behavior and skips the backend. Restoration can wake the existing queue for the verified account and saved repository. Pause settings, rate limits, retry deadlines, repository access checks, and uncertain update verification still apply. Queue events never initiate OAuth restoration. [Token lifecycle and Worker design](TOKEN-LIFECYCLE.md)

## Test automatic restoration in Chrome

Use a dedicated Chrome profile and the development GitHub App. Start the [local backend](#start-the-backend), load or reload the project in `chrome://extensions`, and verify the displayed extension ID matches the callback registered in the App and backend. Keep the development queue paused until the synchronization check. Run only one authorization test at a time against the local backend.

1. Sign into GitHub as account A and click **Connect GitHub** in the popup. Confirm that **Automatically restore GitHub session** is unchecked. Use Chrome's **Exit** or **Quit** command to close every Chrome window and terminate the browser. Reopen the same profile and the popup. It should stay disconnected with no authorization window. In the checks below, use this same full exit when restarting Chrome.
2. Connect interactively as A again, select the authorized development repository, and check **Automatically restore GitHub session**. Close and reopen the popup to confirm the checkbox is saved. Restart Chrome while A is still signed into GitHub. Open the popup and check whether it connects as A without a window and restores the selected repository. In the service worker DevTools **Network** panel, filter on `127.0.0.1:43127` and reopen the popup while the extension session is usable. Expect no new `/github/start` or `/github/exchange` request. Close DevTools before testing worker suspension or restarting Chrome.
3. Leave the opt-in enabled, sign out of GitHub in Chrome, and restart. Open the popup and confirm that restoration stops without a login window. Verify that **Connect GitHub** is available. Reopen the popup and, after closing worker DevTools and letting the worker go idle, open it again. Expect zero additional authorization attempts in that browser session. Connect as A explicitly before continuing.
4. Leave the opt-in enabled for A. If a second approved test account is available, sign out of A on GitHub and sign into account B only. Restart and open the popup. If GitHub silently authorizes B, expect **GitHub account mismatch. Please verify your account and try again.** Check that the popup reveals neither identity nor repository or queue details and that neither test repository received a commit. If GitHub stops before returning a token, use the automated mismatch test or run the development probe with an intentionally incorrect expected ID.
5. With A reconnected and opted in, restart Chrome and stop the backend before opening the popup. Confirm the backend error and absence of a login window. Start the backend, reopen the popup, and confirm it still offers **Connect GitHub** without repeating the silent request. Click **Connect GitHub** to recover explicitly.
6. As A, verify the checkbox is enabled, then click **Disconnect locally**. If a restore is already underway and the popup shows **Restoring GitHub session…**, you can click **Disconnect locally** there as well. Reopen the popup, then restart while A is signed into GitHub. Both checks should leave the extension disconnected. Reconnect interactively and verify the checkbox is off and the original repository and queue are still available. If you connect as B, verify that B starts with the checkbox off and cannot see A's queue entries.
7. To verify synchronization, pause the [development test repository queue](#test-the-persistent-queue-in-chrome), queue one unused sample, opt in for A, and restart. After a successful restore, check that the sample is still pending, synchronization is paused, and the repository head is unchanged. Click **Resume sync** and confirm any saved deadline is honored and the sample syncs once to the original repository. Review the commit and confirm personal notes are intact. If a pending reference update already exists, verify its prior outcome before expecting any new write.

The project owner previously observed successful silent authorization with an existing GitHub browser session and after restarting Chrome. The probe rejected an incorrect expected account, created no extension session, and handled backend unavailability. Those are live observations of the probe. Signed-out behavior, explicit disconnect, and synchronization regression checks for this phase still need live Chrome verification. Automated tests mock Chrome and GitHub, including exchanges and repository requests. [Probe observations](SILENT-AUTHENTICATION.md#observations)

## Test repository selection in Chrome

1. Reload the unpacked extension and connect GitHub. In the development App installation settings, limit Leet2Git Sync to `Arif-kemal/Leet2Git-Test` for the manual test and confirm the installation has Contents read and write access.
2. In the popup, choose **Refresh repositories**. Confirm `Arif-kemal/Leet2Git-Test` appears with the `private` label. Choose it and click **Select and allow sync**.
3. Close and reopen the popup. Confirm the selected repository is restored. Disconnect locally, connect the same account again, and confirm the selection is still available.
4. To test access changes, use the development installation settings to remove access to the test repository or suspend the test installation. Refresh the popup and confirm it reports that the selection is unavailable. Restore the development installation settings after testing. [GitHub App installation settings](https://docs.github.com/en/apps/using-github-apps/reviewing-and-modifying-installed-github-apps)

Selecting or creating a repository in the popup approves sync for the displayed account, repository and visibility. Refreshing the list never grants approval. Future operations that use a saved selection must refresh eligibility and match the repository ID for the current account before proceeding.

## Test managed sample submissions in Chrome

1. Start the local authentication backend and use **Reload** in `chrome://extensions` for the unpacked extension. Open the popup and connect GitHub.
2. Confirm that the development App installation has Contents read and write access to `Arif-kemal/Leet2Git-Creation-Test`. The repository needs an initial commit and an unprotected default branch. Start with `Easy/0009-palindrome-number/` absent to see every transition.
3. Click **Refresh repositories**, choose `Arif-kemal/Leet2Git-Creation-Test`, and click **Select and allow sync**. The **Developer tools** section shows the destination and the **Sample submission** selector.
4. Leave README indexing disabled for this walkthrough. Select each sample in the order below and click **Sync sample solution** after each selection. After every successful sync, use **View commit on GitHub** to inspect the changed files. Each update is one commit. Samples 7 and 8 display **Nothing to update** and leave the branch history unchanged.

| Sample | Expected result |
| --- | --- |
| 1. Python · Wrong Answer | Creates `solution.py`, `README.md`, and `.leet2git.json` under `Easy/0009-palindrome-number/`. |
| 2. Python · Runtime Error | Replaces the retained failed solution and records the newer outcome. |
| 3. Python · Accepted | Replaces the retained failure with an accepted solution. |
| 4. Python · Time Limit Exceeded | Updates the README and metadata. The accepted `solution.py` stays byte-for-byte unchanged. |
| 5. Python · Newer Accepted | Replaces the older accepted solution. The metadata still records the time-limit failure as the latest unsuccessful outcome. |
| 6. JavaScript · Accepted | Adds `solution.js`, updates the README and metadata, and preserves `solution.py`. |
| 7. Python · Duplicate of sample 5 | Leaves the files and branch history unchanged. |
| 8. Python · Older delayed Wrong Answer | Leaves the files and branch history unchanged. |

Check that the original `Easy/0001-two-sum/` sample, root README, and any learning notes are intact. If a response is uncertain, the queue verifies the prior update before any new write to that repository.

## Test personal learning notes in Chrome

1. Reload the unpacked extension, connect GitHub, and select `Arif-kemal/Leet2Git-Creation-Test` as above. Sign into GitHub in Chrome as the same account. Learning notes start disabled. In **Developer tools**, confirm that **Open problem notes on GitHub** is hidden, then click **Enable learning notes**.
2. Choose **1. Python · Wrong Answer** and click **Open problem notes on GitHub**. If Palindrome Number has no note yet, check the branch and the prefilled `Easy/0009-palindrome-number/NOTES.md` path in the creation form. Cancel once and verify the branch history is unchanged, then reopen the editor and commit a short Markdown note on GitHub. You can create the note before the first solution sync. [GitHub file creation](https://docs.github.com/en/repositories/working-with-files/managing-files/creating-new-files)
3. Reopen the popup and use the same button on **6. JavaScript · Accepted**. Confirm that GitHub opens the existing Palindrome Number note and edit it. Select **10. Add Two Numbers** and check that the button opens `Medium/0002-add-two-numbers/NOTES.md` instead.
4. Enable README indexing if desired. Sync available Palindrome Number samples, including **3. Python · Accepted**, **5. Python · Newer Accepted**, **6. JavaScript · Accepted**, and **7. Python · Duplicate of sample 5**. Check that the note retains your edits and that the sync commits and `.leet2git.json` omit `NOTES.md`. Sample 7 leaves the branch history unchanged when sample 5 is already synchronized. Select another repository and confirm that the development notes action is hidden.
5. Restart Chrome and reconnect the same GitHub account with the test repository selected. Confirm that the notes action is visible. Click **Disable learning notes** and verify that the action disappears while the saved file and branch history on GitHub stay intact. Restart and reconnect again to verify that it stays hidden.

Leet2Git saves the preference in this browser by GitHub account and repository. Leet2Git checks the selected repository's default branch and looks up the note in its Git tree to choose the create or edit screen. GitHub uses the account signed into the browser and applies its repository permissions and branch rules when you commit. Anyone with access to the repository can read committed notes. [GitHub file editing](https://docs.github.com/en/repositories/working-with-files/managing-files/editing-files)

## Test personal statistics in Chrome

1. Reload the unpacked extension, connect GitHub, and select `Arif-kemal/Leet2Git-Creation-Test`. Choose **Development samples** under **Statistics source**. In a fresh profile, confirm that **View local statistics** shows collection off and zero observations. Close the view and click **Enable local statistics**.
2. Click **Pause sync**. Queue sample **3. Python · Accepted**, then **8. Python · Older delayed Wrong Answer**, **5. Python · Newer Accepted**, and **7. Python · Duplicate of sample 5**. Open the statistics view. It should show 1 unique problem attempted and solved, 3 submissions, 2 accepted, a 66.7% acceptance rate, and 1 problem first solved after an earlier unsuccessful attempt. The activity dates come from the sample timestamps. The counts are available while the synchronization queue is still paused.
3. Click **Sync now** or **Resume sync**, then close and reopen the statistics view. Check that synchronization leaves the counts alone. Try samples **6. JavaScript · Accepted**, **10. Add Two Numbers**, and **11. Regular Expression Matching** to see more languages, difficulties, and outcomes.
4. Click **Disable local statistics** and submit an unused sample. Reopen the view to verify that the earlier records remain and the totals stay the same. Restart Chrome and reconnect the same account to verify that both the setting and the counts persist.

Statistics cover development samples observed in this browser while collection is enabled. They are separated by GitHub account and data source. A stable submission ID counts once per account and source, including when a submission is delayed, duplicated, or retried. A problem contributes to learning progress when its earliest accepted submission is strictly later than an observed unsuccessful attempt. Time buckets use the submission timestamp in UTC. The view lists up to seven days and four Monday-start weeks with recorded activity.

The local buffer keeps up to 128 pending observations per browser profile, including observations waiting after a storage failure. The extension retries pending work on worker restart, a new observation, or an explicit view request. Disabling collection stops new observations while already staged observations can finish. Statistics retain up to 20,000 unique submissions per account and data source and 100,000 per profile, without automatic eviction. A full buffer or storage failure can leave submissions missing from statistics, and the popup reports the affected state. [Storage and measurements](PERFORMANCE.md#local-statistics-performance)

## Test README indexing in Chrome

1. Start the backend using the command above, reload the unpacked extension in `chrome://extensions`, and connect GitHub. In the popup, refresh repositories and select `Arif-kemal/Leet2Git-Creation-Test`.
2. Review the root README on GitHub. In the popup, click **Enable README indexing** to approve adding a marked index to that repository. The setting takes effect on the next sample synchronization that changes files.
3. Select **9. Same Tree · JavaScript · Accepted** and click **Sync sample solution**. Open **View commit on GitHub** and verify that one commit adds the solution files and the root index. If Palindrome Number already has managed metadata, the index includes it on initialization. Otherwise, sync **1. Python · Wrong Answer** next. The **Easy** section lists #9 before #100. The unmanaged Two Sum sample remains outside the index.
4. Sync **10. Add Two Numbers · Python · Accepted**, then **11. Regular Expression Matching · Python · Wrong Answer**. Verify that #2 appears under **Medium** and #10 under **Hard**. Sample rows carry a sample-data label and the counts separate them from genuine problems.
5. If Palindrome Number lacks a JavaScript solution, sync **6. JavaScript · Accepted** and check that its single row links to both languages. Repeating the same sample shows **Nothing to update** and keeps the branch history unchanged.
6. If starting with Python and JavaScript for Palindrome Number, sync options **12. Palindrome Number · C · Accepted**, **13. Palindrome Number · C++ · Accepted**, and **14. Palindrome Number · Java · Accepted** in that order. After each sync, open the repository root README and compare the **Solutions** cell with the table below. Hover over **+1** or **+2** on a desktop browser to see every language. Click or tap either link to open the problem README and find every solution. The Same Tree row has one language link throughout.
7. For a conflict check, edit one line inside the generated index before syncing a remaining new sample. Verify that the popup reports the index conflict, the sample files synchronize, and the root README bytes remain as you edited them. **Disable README indexing** pauses index updates and leaves the section in place.

| Palindrome Number after syncing | Root README links | Tooltip on the last link |
| --- | --- | --- |
| Python and JavaScript | JavaScript, Python | |
| Option 12 | C, JavaScript, Python | |
| Option 13 | C, C++, JavaScript, +1 | C, C++, JavaScript, Python |
| Option 14 | C, C++, Java, +2 | C, C++, Java, JavaScript, Python |

## README index ownership and recovery

The index lives in a root `README.md` between `<!-- LEET2GIT:START -->` and `<!-- LEET2GIT:END -->`. A hidden HTML comment stores a versioned cache of the displayed rows and a SHA-256 integrity hash that covers the cache and generated Markdown. Leet2Git preserves the exact text outside the markers and skips alternate root README filenames. An authenticated GitHub account and repository pair holds the local opt-in and the last verified branch head. At that head, a sync can reuse the sealed rows and verify only the problem being updated. Initial indexing, a changed remote head, or a fresh opt-in triggers a check of candidate problem directories under `Easy`, `Medium`, and `Hard`. Only problem metadata with matching managed files contributes rows.

An intact index generated with the earlier full-language layout remains valid. The compact layout takes effect the next time its index rows change.

If the app reports a conflict, review the root README and the affected problem metadata. To recover an edited section, restore a known-good managed block from Git history while keeping personal text, or back up the block and manually remove it, including both markers and the hidden index comment. Then click **Disable README indexing** and **Enable README indexing** to approve initialization again. The next meaningful sync checks the managed problem directories and adds a new section. Unmanaged sample folders such as the original Two Sum remain excluded.

## Test the persistent queue in Chrome

1. Start the backend using the command above, reload the unpacked extension at `chrome://extensions`, and connect GitHub. Refresh repositories and select `Arif-kemal/Leet2Git-Creation-Test`. The App needs Contents read and write access, and the test branch needs an initial commit.
2. Select a development sample and click **Sync sample solution**. Verify that the **Sync queue** returns to **Queue is empty** on confirmation. A sample with a meaningful change shows a commit link. A sample already synchronized can complete with **Nothing to update**.
3. With GitHub connected and the test repository selected, disconnect the computer from the network. Open the popup if it closed and submit one sample while the local connection and selection are still displayed. Wait for **Retry scheduled**. Submit the same sample again and confirm that the pending count stays at one. Submit a different sample and confirm that the count increases to two. For easy comparison, use samples from different problems, such as **9. Same Tree** and **10. Add Two Numbers**.
4. At `chrome://extensions`, click **Reload** while still offline. Reopen the popup and confirm the submissions are still pending and waiting for authentication. Restore the network and reconnect the original GitHub account. Keep the test repository selected and wait until the displayed retry deadline. Confirm that both eligible entries finish without a second sample click.
5. Repeat the offline enqueue with another sample, close Chrome completely, and reopen it. Confirm the queue still shows pending work. Restore the network, connect the original account, and select the test repository. A saved retry deadline still applies after sign-in.
6. To check repository isolation, queue a sample offline, restore the connection, and select another accessible repository before the retry deadline. Confirm the popup reports that the entry is waiting for its original destination and that the other repository receives no commit. If a second GitHub account is available, disconnect locally and connect it to verify that it cannot process or view the original entry's details. Reconnect the original account and select the test repository to finish.
7. If the queue shows **Needs attention**, resolve the reported problem, then use **Retry** while connected to the original account and test repository. For an ambiguous update, the next eligible attempt checks GitHub for the existing commit first. Use the queue status and GitHub branch history to confirm the result.

The queue has a limit of 50 entries and 2 MiB of UTF-8 JSON, including room for status updates. It stores validated source code in the local Chrome profile with trusted extension access. Authorization credentials stay in their existing authentication context. Confirmed entries are removed from the queue. A full queue reports the failure before contacting GitHub.

Temporary failures get up to three automatic retries after the initial attempt, with delays of one, two, and four minutes. GitHub's valid retry headers can require a longer wait. An ambiguous attempt uses its next eligible slot to verify the old reference update. A confirmed absent commit can be retried in a separate slot. Blocked entries and entries that reach the automatic limit remain stored for review. A one-shot `alarms` wakeup handles deadlines and interrupted processing. Chrome can deliver an alarm later than its scheduled time. [Chrome alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms) · [GitHub rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit)

## Test caching and repository isolation in Chrome

1. Start the backend, reload the unpacked extension in `chrome://extensions`, and connect GitHub. Refresh repositories with both `Arif-kemal/Leet2Git-Creation-Test` and a second accessible repository in view. Select the test repository as A. Use the other repository only for the selection check as B.
2. On A, sync a development sample. Repeat the same sample while the extension worker is still active. Check for **Nothing to update** and verify that the duplicate added no commit. You can repeat after reloading and reconnecting to check the same result with a fresh worker.
3. Refresh the picker while online, then disconnect from the network. While the recent selection and list are still visible, enqueue a different test sample on A. When the queue displays **Retry scheduled**, use the picker to select B before that deadline. Restore the network and allow the deadline to pass.
4. Verify that the queue shows a submission waiting for its original repository and that B's branch history gained no Leet2Git commit. Select A again and confirm the queue completes. Check A's history for the submission's commit or **Nothing to update** if the fixture was already present.

For reproducible API counts, run the mocked benchmark instead of comparing Chrome wall-clock times. [Benchmark and measured results](PERFORMANCE.md)

## Test pause, resume, and Sync now in Chrome

1. Start the backend with `node --env-file="$HOME/.config/leet2git/auth.env" dev/auth-server.mjs`. Reload the unpacked extension in `chrome://extensions`, open the popup, and connect GitHub.
2. Refresh repositories and select `Arif-kemal/Leet2Git-Creation-Test`. Confirm the test App has Contents read and write access and the repository has an initial commit. Automatic synchronization starts on for a repository with no saved preference.
3. In **Sync queue**, click **Pause sync**. From the development selector, choose sample **9. Same Tree** and click **Queue sample solution**. Repeat with **10. Add Two Numbers**. The popup should show two pending entries. Confirm the GitHub branch history has not advanced.
4. Click **Reload** at `chrome://extensions` and reopen the popup. Confirm that the queue survived. Connect the original GitHub account again if prompted and select the test repository. The popup should show **Automatic synchronization is paused** and both entries should still be pending.
5. Click **Sync now** once. The two eligible items should finish in FIFO order while automatic synchronization remains paused. For each fixture that changes files, verify one commit on GitHub. An already synchronized fixture completes without a new commit.
6. Queue sample **11. Regular Expression Matching**. Confirm it stays pending while paused. Click **Resume sync** and confirm the item finishes automatically and the popup shows **Auto-sync on**.
7. Submit sample 11 again. Confirm **Nothing to update** and check that the branch history has no additional commit.

Pause is saved by GitHub account and repository. A claimed operation can finish safely after a pause. A paused queue still saves new submissions and keeps its deadlines and publication records. **Sync now** processes only the eligible submissions present when clicked. **Retry** is available for an individual blocked item after its cooldown and uses the same destination, authorization, ownership, and publication checks. An uncertain update is checked before Leet2Git attempts another write.

Paused destinations do not schedule automatic retries. Resume restores scheduling from the saved deadlines. GitHub throttling can apply to the current account across repositories, including during a manual pass. The popup shows the next eligible time when available. Use the automated suite to test rate limits. [GitHub REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit)

## Run automated tests

The Node.js suite mocks network requests and the Chrome APIs used by the service worker.

```bash
node --test --test-isolation=none tests/*.test.mjs
```

## Before distribution

The `http://127.0.0.1/*` manifest permission is for local development. The backend checks its exact host and port, the configured Chrome origin, the callback URI, and a five-minute, single-use state and PKCE challenge before exchanging a code. Keep the development server and environment file out of the distributable extension.

A production release needs a production token exchange design, secure refresh-token rotation and restart recovery, and server-side revocation. Replace the development loopback permission for that release.

## Test the Cloudflare Worker

A successful hosted sign-in normally sends two POST requests to the Worker, one to `/github/start` and one to `/github/exchange`. Silent sign-in uses the same flow. With a valid session, syncing sends no requests to the Worker. Code, notes and repository requests go directly from the extension to GitHub.

To check actual traffic, open **Workers & Pages** in Cloudflare, select **leet2git-auth**, then open **Metrics**. Check **Invocations** for the time range you want. This includes traffic from other clients and failed requests.

Run the mocked tests and check the bundle from the project root. The dry run does not publish the Worker.

```bash
node --test tests/auth-worker.test.mjs
npx wrangler@4 deploy --dry-run --config worker/wrangler.jsonc
```

### Before a hosted test

- Check that you control the Worker and its exact hostname. Forks should set their own trusted hostname in `src/github/auth.js` before enabling hosted login.
- Set the four values from the local setup as Worker secrets. Add an independent `LEET2GIT_SIGNING_KEY` with 32 random bytes encoded as 64 lowercase hex characters. Keep these values out of the repository, extension, logs and chat. Keep the existing Chrome callback registered with GitHub.
- Deploy with the supplied Wrangler config to include both rate limiters. Each endpoint allows roughly 3 requests per 10 seconds from a single network address and 60 per minute across a Cloudflare location. That leaves room for other users when one source keeps retrying. [Cloudflare applies approximate limits per location](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/). A shared network can affect several users. The Worker sends a keyed identifier that changes every five minutes to the burst limiter. Requests without an address share a fallback bucket. Missing bindings or credentials disable login.
- These limits protect the login service and GitHub. Requests that reach the Worker can still consume the daily quota. Keep the free plan for the pilot. A login outage leaves existing sessions usable until their tokens expire.
- Use **Only select repositories** for the test installation. Review the GitHub App permissions before release. The sign-in flow uses PKCE and does not require Device Flow. Disable Device Flow in the GitHub App settings if no other client needs it.
- For the pilot, use the checked-in manifest. For your own Worker, set the same exact HTTPS host in the manifest and in `src/github/auth.js`. Keep the GitHub API permission. Reload the same extension from the same folder so its ID stays the same.
- Stop the local server and test a fresh sign-in with sync paused. Confirm the expected GitHub account. A cached session alone does not test the Worker. Restore the loopback permission and reload to switch back.

### How a sign-in works

The Worker signs the state, PKCE challenge, client, extension origin, callback, purpose and five-minute lifetime. The extension keeps the signed attempt in memory during sign-in. Only the Worker receives the signature with the code and verifier. The Worker checks the signature before it contacts GitHub. It returns the access token and expiry and discards the refresh token. It never switches a failed exchange to another backend.

The Worker has no shared login table. A signed attempt can be presented again until it expires. GitHub enforces single use of the authorization code. The origin check limits browser access, but a direct client can set its own Origin header. This test setup allows one registered extension ID. Review the public release ID and traffic limits before wider use.
