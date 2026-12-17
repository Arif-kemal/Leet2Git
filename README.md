# Leet2Git

Leet2Git is a free, open-source, ad-free browser extension project for syncing LeetCode submissions to GitHub. It aims to help developers organize their solutions, learn from unsuccessful attempts, and track their progress.

## Development status

The Manifest V3 extension supports a development-only GitHub connection through a local Node.js backend. In the development popup, users can opt in to learning notes and open the selected sample problem's `NOTES.md` in GitHub's editor. Notes belong to the repository user and remain outside synchronization. Users can also opt in to local statistics for development samples observed in their browser. Automated LeetCode integration is pending clarification of what the platform permits.

See the [local GitHub authentication setup](docs/AUTHENTICATION.md) for startup and Chrome testing instructions.

See the [development roadmap](docs/ROADMAP.md) for future synchronization work.

## Manual submission capture (Phase 4.0)

We added an **Alt+G** shortcut to preview your own completed LeetCode practice submissions. We use Chrome's temporary tab access to read the visible problem details and submitted code on the page. The preview is local and the capture flow makes no network requests.

1. In `chrome://extensions`, turn on **Developer mode** and load the Leet2Git folder with **Load unpacked**. If it is already installed, select **Reload**.
2. On `leetcode.com`, open a problem's **Submissions** tab and select one of your completed attempts. Use a result at `/problems/<slug>/submissions/<id>/` with the problem title, difficulty, and full submitted code visible. If the problem details are hidden, place the **Description** and **Submissions** panes side by side. Expand the code if it is folded.
3. Press **Alt+G** and compare the preview with the result page. Check the verdict, language, and code indentation. A displayed timestamp keeps its original format. If the shortcut does not fire, check its assignment in `chrome://extensions/shortcuts`.
4. Repeat with an unsuccessful attempt. Try the shortcut on a contest page or the submissions list and check that the preview shows an error.

The prototype depends on the English submission layout. It supports individual practice results on `leetcode.com`. Hidden fields, older URLs, and changed page layouts can produce an error.

When capture fails on a submission result, we open **Capture diagnostics** in the preview. It shows which fields we found and which checks failed. If the **Accepted** tab hides the **Description** tab, the problem title and difficulty may show as missing even when the verdict and submitted code are detected. A folded code block shows as incomplete.

Press **Alt+G** on `/problems/<slug>/description/` to check what the page keeps mounted after switching to **Description**. We count result panels, hidden panels, and submitted-code block candidates outside the editor. We check the navigation entries Chrome exposes for this tab for matching practice submission URLs. An ID found only in history is a candidate. The report shows counts and availability only.

### Local capture session prototype

We use bundled samples to try a capture session. After reloading the unpacked extension, copy its ID from `chrome://extensions` and open `chrome-extension://<extension-id>/dev/capture-session.html` in a tab. Press **Alt+G** once and select different results for the same problem. Switch back to **Description**, edit the draft, and reopen a result to check that its saved code and count stay the same. Try the two accepted results with identical code and different IDs to see both attempts counted.

We save the active problem and verified snapshots in `chrome.storage.session` by tab. Reload the fixture to check that the session and count return. Pressing **Alt+G** again, changing the problem, or closing the tab clears its session. Worker restarts use the saved state, and sessions have no idle timeout. We cap storage at 32 snapshots per tab and 512 KiB across the fixture. When a limit blocks a write, we keep the snapshots already saved.

Hover over the capture badge or focus it with **Tab** for the attempt count and shortcut. Gray means inactive, green means active, and amber shows a check or storage issue. On LeetCode, **Alt+G** still uses the manual preview and diagnostics.

## Planned features

- Sync submissions to GitHub through its REST API.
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

Feedback and contributions are welcome. Open an issue to discuss ideas or report a problem, or submit a pull request with a proposed change.

## Disclaimer

Leet2Git is independent of LeetCode and GitHub. Users solve problems and submit their own solutions. Reproducing problem statements and accessing hidden test cases are outside the project's scope.

## License

[MIT License](LICENSE)
