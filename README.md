# Leet2Git

Save your LeetCode practice submissions to GitHub and keep track of what you learned along the way. Leet2Git is a free, open-source Chrome extension with no ads.

![Leet2Git popup in light and dark themes. Auto-sync is on in the light view and paused in the dark view.](docs/images/popup.png)

*Preview with sample data. The popup follows your system theme.*

The cat beside your GitHub name smiles when you’re connected and sleeps when the extension has no confirmed GitHub connection.

## Getting started

Leet2Git is in development. The pilot uses a Cloudflare Worker for GitHub sign-in. Only the registered extension ID can use this service. If you load your own copy, follow the [local setup guide](docs/AUTHENTICATION.md).

1. Connect GitHub and open **Repository**. Check the name and visibility, then click **Select and allow sync**. A private test repository is a good place to start.
2. Open a completed practice submission and press **Alt+G** to preview it. For a series of attempts, turn on **Capture sessions** and press **Alt+G** on the problem to start. Press it again to stop.
3. With auto-sync on, the first verified capture goes straight to the queue. The cat on LeetCode counts local captures. The **Sync queue** in the popup shows what is waiting for GitHub.

**Local statistics** lets you opt in to progress tracking. Open **Settings** for README indexing and automatic GitHub session restoration. **Developer tools** contains test actions that can write to the selected repository.

See the [roadmap](docs/ROADMAP.md) for planned work.

## Manual submission capture and synchronization

Use **Alt+G** to preview your own completed LeetCode practice submissions. The shortcut uses Chrome's temporary tab access to read the visible problem details and submitted code.

1. In `chrome://extensions`, turn on **Developer mode** and load the Leet2Git folder with **Load unpacked**. If it is already installed, select **Reload**.
2. On `leetcode.com`, open a problem's **Submissions** tab and select one of your completed attempts. Use a result at `/problems/<slug>/submissions/<id>/` and expand the submitted code if it is folded. Press **Alt+G** to read the result, even if it was completed earlier.
3. If the problem details are hidden, switch to **Description** in the same tab and press **Alt+G** again. We join the visible details with results saved for that problem and tab. You can also press **Alt+G** on Description first. The preview and Leet2Git badge show the captured count. Select the cat in the bottom right (or bottom left if a control is in the way) to see each attempt's ID, verdict, and displayed time. If the shortcut does not fire, check its assignment in `chrome://extensions/shortcuts`.
4. Repeat with an unsuccessful attempt. Try the shortcut on a contest page or the submissions list and check that the preview shows an error.

Capture depends on the English submission layout and a valid absolute date and time. Leet2Git uses an explicit time zone when LeetCode provides one. Otherwise it uses the browser's local time zone on the submission date, including daylight saving time. The preview preserves the displayed time and shows when the zone was inferred. Each submission ID counts once per problem in the same tab. Browser session storage retains up to 32 result snapshots across that tab's problems. Press **Alt+G** again on an existing result or on **Description** to recheck saved attempts. The number on the cat counts local captures, including failed attempts. Check the queue for GitHub sync status.

Leet2Git compares the account profile path in the LeetCode toolbar with the visible author's profile path in the result header before reading submitted code. It can check profile links inside the collapsed **User Menu** attached to the account button without opening the menu or reading its text. **Capture diagnostics** shows **LeetCode account**, **Result author** and **Ownership**. If either link is missing or ambiguous, or the accounts differ, that attempt stays out of capture history, statistics and the sync queue. A direct link around the account picture in the practice toolbar also works when the menu is closed. The check ignores profile links inside the submission panel and the editor. Layouts without both links are currently unsupported.

The extension briefly passes the account handle to its own background worker. It stores a salted comparison value for each tab and problem in browser session storage. The profile names used for this check stay out of the preview, statistics, Cloudflare and GitHub. After switching LeetCode accounts, start in a new tab. This check relies on the rendered page and cannot authenticate a modified page.

When capture fails on a submission result, we open **Capture diagnostics** in the preview. It shows which fields we found and which checks failed. If the **Accepted** tab hides the **Description** tab, the problem title and difficulty may show as missing even when the verdict and submitted code are detected. A folded code block shows as incomplete.

Press **Alt+G** on `/problems/<slug>/description/` to check what the page keeps mounted after switching to **Description**. We count result panels, hidden panels, and submitted-code block candidates outside the editor. We check the navigation entries Chrome exposes for this tab for matching practice submission URLs. An ID found only in history is a candidate. The report shows counts and availability only.

### Test synchronization in Chrome

1. Reload the unpacked extension and connect GitHub. Choose a private test repository with an initial commit and GitHub App write access. Click **Select and allow sync**. In the popup, enable local statistics and pause synchronization.
2. Capture an **Accepted** result with a displayed submission date and time. If needed, capture **Description** in the same tab to add problem details. Check that it enters the queue without a second prompt. Capture the same result again while paused. Check that the queue and statistics each show one submission.
3. Click **Resume sync**. Check that GitHub contains the submitted code, the problem README, and `.leet2git.json`. Capture a later **Wrong Answer** with a different ID in the same language. The previously approved repository queues it automatically. Check that the GitHub metadata shows the latest failure, the solution file still contains the accepted code, and local statistics show two submissions for one solved problem.

We remember the GitHub account, repository and visibility you approved. If visibility changes, use **Refresh repositories** and check the destination. The queue keeps your code. Each blocked upload needs its own approval. Older entries without visibility need the same review. Approving a queued upload does not turn on automatic sync for the new visibility.

We check visibility before uploading files and again before updating the branch. GitHub can change visibility between requests. Making a repository public also exposes its existing code. Keep sensitive work in a separate private repository.

The queue keeps its original destination and can retry after a network failure. Development samples have their own opt-in setting and statistics view.

### Meet the capture cats

- **Gray** sleeps when capture is off or manual capture has no saved attempts.
- **Blue** watches for the first attempt in an active session.
- **Mint** smiles when you have saved attempts, including Wrong Answer and Runtime Error.
- **Orange** asks you to check details, review the GitHub destination, or resolve a capture issue.

The cat changes expression when its state changes. The counter gives a small bounce on a new save. Both effects follow your system's reduced motion setting.

### Experimental capture sessions (Phase 4.5)

Enable **Capture sessions** in the extension popup to switch **Alt+G** from manual preview to session control. Press it on a practice problem to start, and press it again to stop. The badge shows whether capture is active and how many distinct attempts are saved. Open the badge for the attempt list, **Capture details**, or **Review GitHub destination**. If you selected a repository in an older version without approving sync, you can approve it here or in the popup.

Start on **Description** and leave the session active while you submit. Leet2Git watches for completed results, including failed attempts. You can also start on a completed result or open an older attempt. If problem details are missing, open **Description** once in the same tab. Expand folded submitted code if needed.

LeetCode can change the URL while the previous result is still visible. The session checks the verdict and submitted code separately, even when LeetCode reuses the same panel. If a result is ambiguous, open **Capture details** to see what is missing. You can reload the submission detail page if the ID is unavailable. The session reattaches on same-problem reloads while Chrome's temporary tab access is available. Switching tabs keeps the session ready when you return. Changing the problem, closing the tab, or turning off the setting ends observation.

Two submissions can have the same code and displayed minute. We track each verified ID separately. After a new Submit, we check for a refreshed verdict and submitted code and read the candidate again on the next frame. **Capture details** shows which signals we saw. An ambiguous result stays out of the queue.

If **Automatically restore GitHub session** is enabled, starting capture with **Alt+G** can try to reconnect silently. Connect GitHub and select your repository before submitting. Captures without an original destination stay local even after you reconnect.

To test the full session workflow, connect GitHub, select a private test repository, enable local statistics, and pause synchronization. Enable the experiment and start on **Description** with **Alt+G**. Open an existing accepted result, or submit and wait for the visible completed result. Check that the attempt appears in the queue without another click. Revisit that ID and reload its page to check that it still counts once. Capture a later failure in the same language, then resume sync. Verify that GitHub still has the accepted code, the metadata shows the later failure, and real statistics show two submissions. Press **Alt+G** to stop and open a different result to check that the count stays fixed. Disable the setting to return to manual capture.

### Local capture session prototype

We use bundled samples to try a capture session. After reloading the unpacked extension, copy its ID from `chrome://extensions` and open `chrome-extension://<extension-id>/dev/capture-session.html` in a tab. Press **Alt+G** once and select different results for the same problem. Switch back to **Description**, edit the draft, and reopen a result to check that its saved code and count stay the same. Try the two accepted results with identical code and different IDs to see both attempts counted.

We save the active problem and verified snapshots in `chrome.storage.session` by tab. Reload the fixture to check that the session and count return. Pressing **Alt+G** again, changing the problem, or closing the tab clears its session. Worker restarts use the saved state, and sessions have no idle timeout. We cap storage at 32 snapshots per tab and 512 KiB across the fixture. When a limit blocks a write, we keep the snapshots already saved.

Hover over the cat or focus it with **Tab** for the attempt count and shortcut. Press **Escape** to dismiss the tooltip.

## Planned features

- Archive successful and unsuccessful submissions. For each problem, keep the latest successful solution, or the latest unsuccessful solution if no successful one exists.
- Record submission results and error categories such as Wrong Answer, Runtime Error, and Time Limit Exceeded.
- Organize solutions into Easy, Medium, and Hard directories, with problems sorted by their numerical IDs.
- Automatically generate English READMEs that list programming languages and link to solutions on GitHub and the original problems on LeetCode.
- Link to personal LeetCode submissions where permitted and technically available.

## Technology stack

JavaScript, HTML, CSS, Chrome Extension Manifest V3, and the GitHub REST API.

## Technical goals

- Use asynchronous synchronization, caching, and a persistent operation queue.
- Aim for one Git commit per synchronization operation and a sync time of 5–10 seconds under normal conditions.
- Minimize dependencies and prioritize security, privacy, performance, and simplicity.

## Contributing

Want to help? Our [contribution guide](CONTRIBUTING.md) shows how to try a capture without signing in, report a bug, and send your first pull request.

## Disclaimer

Leet2Git is independent of LeetCode and GitHub. Users solve problems and submit their own solutions. Reproducing problem statements and accessing hidden test cases are outside the project's scope.

## License

[MIT License](LICENSE)
