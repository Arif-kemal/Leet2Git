# Local GitHub authentication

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

The authorization request uses `offline_access` to ask for an expiring GitHub App user token. The local backend requires an expiry in GitHub's response and discards the refresh token. Keep the environment file private and outside any extension package. [GitHub App user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)

## Test in Chrome

1. Open `chrome://extensions`, enable **Developer mode**, and use **Load unpacked** to select the repository root. Use **Reload** if this checkout is already loaded.
2. Compare the displayed extension ID with `hamhceamabkgdojnmceepkgndakhehkg`. If it differs, use the unpacked installation with the registered ID or register the new exact `https://<id>.chromiumapp.org/github` callback for the development App, then update both backend settings.
3. Open the popup, choose **Connect GitHub**, and cancel the GitHub window. Reopen the popup if Chrome closed it when showing the window. Verify that you can retry.
4. Choose **Connect GitHub** again and authorize Leet2Git Sync on GitHub as the maintainer. Reopen the popup and verify that it shows **GitHub connected as** followed by your GitHub username. The extension verifies identity with `GET /user`. Use `Arif-kemal/Leet2Git-Test` for authentication and repository selection testing.
5. Close the popup and any worker DevTools, let the worker go idle, and reopen the popup. Confirm that the username survives worker suspension. Then choose **Disconnect locally** and confirm that the popup stays disconnected after reopening. A Chrome restart also clears the session.
6. Stop the local backend and try **Connect GitHub**. Verify that the popup points you to the backend. Restart it and retry.

**Disconnect locally** clears this browser's Leet2Git session. GitHub manages revocation separately under **Settings → Applications → Authorized GitHub Apps**. [GitHub guidance on reviewing authorized Apps](https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps)

## Test repository selection in Chrome

1. Reload the unpacked extension and connect GitHub. In the development App installation settings, limit Leet2Git Sync to `Arif-kemal/Leet2Git-Test` for the manual test and confirm the installation has Contents read and write access.
2. In the popup, choose **Refresh repositories**. Confirm `Arif-kemal/Leet2Git-Test` appears with the `private` label. Choose it and click **Select repository**.
3. Close and reopen the popup. Confirm the selected repository is restored. Disconnect locally, connect the same account again, and confirm the selection is still available.
4. To test access changes, use the development installation settings to remove access to the test repository or suspend the test installation. Refresh the popup and confirm it reports that the selection is unavailable. Restore the development installation settings after testing. [GitHub App installation settings](https://docs.github.com/en/apps/using-github-apps/reviewing-and-modifying-installed-github-apps)

Selections are saved by GitHub account ID. Future operations that use a saved selection must refresh eligibility and match the repository ID for the current account before proceeding.

## Test managed sample submissions in Chrome

1. Start the local authentication backend and use **Reload** in `chrome://extensions` for the unpacked extension. Open the popup and connect GitHub.
2. Confirm that the development App installation has Contents read and write access to `Arif-kemal/Leet2Git-Creation-Test`. The repository needs an initial commit and an unprotected default branch. Start with `Easy/0009-palindrome-number/` absent to see every transition.
3. Click **Refresh repositories**, choose `Arif-kemal/Leet2Git-Creation-Test`, and click **Select repository**. The **Development only** section shows the destination and the **Palindrome Number sample submission** selector.
4. Select each sample in the order below and click **Sync sample solution** after each selection. After every successful sync, use **View commit on GitHub** to inspect the changed files. Each update is one commit. Samples 7 and 8 display **Nothing to update** and leave the branch history unchanged.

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

Check that the original `Easy/0001-two-sum/` sample, root README, and any learning notes are intact. If a response is uncertain, the next click checks the prior update. Click again after verification to send the selected sample.

## Run automated tests

The Node.js suite mocks network requests and the Chrome APIs used by the service worker.

```bash
node --test --test-isolation=none tests/*.test.mjs
```

## Before distribution

The `http://127.0.0.1/*` manifest permission is for local development. The backend checks its exact host and port, the configured Chrome origin, the callback URI, and a five-minute, single-use state and PKCE challenge before exchanging a code. Keep the development server and environment file out of the distributable extension.

A production release needs a production token exchange design, secure refresh-token rotation and restart recovery, and server-side revocation. Replace the development loopback permission for that release.
