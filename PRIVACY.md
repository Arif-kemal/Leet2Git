# Leet2Git privacy policy

Updated December 25, 2026

Leet2Git helps you save your own LeetCode practice submissions to a GitHub repository you choose. You can preview a submission without connecting GitHub.

## When you capture a submission

When you press **Alt+G**, Leet2Git reads the open practice page. With **Capture sessions** enabled, the shortcut starts or stops watching results for that problem in that tab. Changing problems or closing the tab ends the session. A session can capture unsuccessful attempts and older results you open.

Leet2Git compares the profile link in the account menu with the result author's profile link. It can read the link while the menu is closed. The account name is used locally for this check. The session keeps a salted hash to detect an account change. Leet2Git does not send the account name from this check to GitHub or Cloudflare.

A capture includes the problem number, title, URL slug, difficulty, submission ID, language, submitted code, verdict and submission time. Check your code and comments for private information before you sync.

## When you connect GitHub

GitHub handles sign-in and authorization. The hosted version uses a Cloudflare Worker to exchange a temporary authorization code for a GitHub access token. The Worker processes the extension origin, callback address and sign-in verification values. It uses the connecting IP address to generate a short-lived rate limit key. The Worker returns the expiring access token to the extension and discards the refresh token. The extension sends solution files directly to GitHub.

Leet2Git uses the GitHub API to verify your account, list accessible repositories and read and update files in the selected repository. It can also create a repository when you request one. Choose **Only select repositories** during GitHub App installation to limit access. Selecting a destination in Leet2Git does not narrow the permissions you granted on GitHub.

## What others can see

When you allow sync, verified submissions can be queued and sent automatically. People with access to the repository can see the saved code, problem details, submission history and Git commits. Anyone can see them in a public repository. Optional README indexing also adds links and progress information to the repository README.

Leet2Git does not sell your data or use it for advertising. See [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) and [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/) for how these services process data.

## What stays in Chrome

- Chrome session storage holds the temporary GitHub session, capture previews and tab-specific results. Closing a problem tab ends its capture session.
- Local extension storage keeps settings, repository selections, sync approvals and pending work across browser restarts. A queued item can contain your code until syncing finishes. Keep this in mind on shared computers.
- **Local statistics** is optional. Turning it off stops new observations and keeps your previous records. **Automatically restore GitHub session** is also optional and can attempt to sign you back in when you open the popup or start a capture.

## How to stop or remove data

Use **Pause sync** to pause automatic uploads. **Disconnect locally** clears the local GitHub session and turns off automatic sign-in. It keeps the queue and preferences. You can [revoke authorization](https://github.com/settings/apps/authorizations) and [manage repository access](https://github.com/settings/installations) on GitHub.

Removing the extension clears its Chrome extension storage, including unsent work. Disconnecting or uninstalling leaves existing commits on GitHub. Manage those separately in your repository. Earlier commits can still contain a file after you delete it.

Ask general questions in [Discussions](https://github.com/Leet2Git-Community/Leet2Git/discussions). If private information may have been exposed, [report it privately](SECURITY.md). Leave tokens, cookies and private code out of reports.
