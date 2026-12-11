# Leet2Git

Leet2Git is a free, open-source, ad-free browser extension project for syncing LeetCode submissions to GitHub. It aims to help developers organize their solutions, learn from unsuccessful attempts, and track their progress.

## Development status

The Manifest V3 extension supports a development-only GitHub connection through a local Node.js backend. In the development popup, users can opt in to learning notes and open the selected sample problem's `NOTES.md` in GitHub's editor. Notes belong to the repository user and remain outside synchronization. Automated LeetCode integration is pending clarification of what the platform permits.

See the [local GitHub authentication setup](docs/AUTHENTICATION.md) for startup and Chrome testing instructions.

See the [development roadmap](docs/ROADMAP.md) for future synchronization work.

## Planned features

- Sync submissions to GitHub through its REST API.
- Archive successful and unsuccessful submissions. For each problem, keep the latest successful solution, or the latest unsuccessful solution if no successful one exists.
- Record submission results and error categories such as Wrong Answer, Runtime Error, and Time Limit Exceeded.
- Organize solutions into Easy, Medium, and Hard directories, with problems sorted by their numerical IDs.
- Automatically generate English READMEs that list programming languages and link to solutions on GitHub and the original problems on LeetCode.
- Link to personal LeetCode submissions where permitted and technically available.
- Track local submission statistics.

Topic-based organization is reserved for future versions. Optional AI features may be introduced through community contributions.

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
