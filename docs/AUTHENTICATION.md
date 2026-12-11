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

## Test sample synchronization in Chrome

1. Start the local authentication backend and use **Reload** in `chrome://extensions` for the unpacked extension. Connect GitHub in the popup.
2. Confirm the development App installation has Contents read and write access to `Arif-kemal/Leet2Git-Creation-Test`. That repository needs an initial commit and an unprotected default branch for this test. For the first sync, leave both sample file paths absent.
3. In the popup, click **Refresh repositories**, choose `Arif-kemal/Leet2Git-Creation-Test`, and click **Select repository**. Confirm the **Development only** section displays this destination and **Ready to sync**.
4. Click **Sync sample solution** once. Wait for **Sample solution synchronized successfully**, then open **View commit on GitHub**. Verify that the default branch advanced by one commit and the commit adds exactly `Easy/0001-two-sum/solution.py` and `Easy/0001-two-sum/README.md`. Check that the README labels the sample and that the repository README and any learning notes are intact.
5. Click **Sync sample solution** again. Verify that the popup shows **Nothing to update** and the branch history is unchanged. If an earlier response was uncertain, the next click checks the branch history before any further synchronization attempt.

## Run automated tests

The Node.js suite mocks network requests and the Chrome APIs used by the service worker.

```bash
node --test --test-isolation=none tests/*.test.mjs
```

## Before distribution

The `http://127.0.0.1/*` manifest permission is for local development. The backend checks its exact host and port, the configured Chrome origin, the callback URI, and a five-minute, single-use state and PKCE challenge before exchanging a code. Keep the development server and environment file out of the distributable extension.

A production release needs a production token exchange design, secure refresh-token rotation and restart recovery, and server-side revocation. Replace the development loopback permission for that release.
