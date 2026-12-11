# Development roadmap

Future synchronization work follows the existing submission rules, caching and persistent queue requirements, learning goals, and platform limits in the [project README](../README.md).

- Use lightweight, event-driven background processing to minimize CPU and memory use.
- Give users the option to pause and resume automatic synchronization.
- Let users manually sync pending operations or retry unsuccessful synchronization operations.
- When GitHub is disconnected, show a clear error with a button or link to start the GitHub connection process.
- Protect user-written learning notes and unrelated user files from overwrites during every synchronization.

## GitHub account and repository setup

- Let users connect a GitHub account and identify the authenticated user.
- List repositories the connected user can write to and let them select an existing public or private repository.
- Let users create a public or private repository from Leet2Git. Suggest `Leet2Git` as the repository name and allow a custom name.
- Remember the selected repository locally for future synchronizations.

## Release checklist

- Remove the development sample fixture and its service worker import, the sample action, recovery storage, and popup control before packaging a production release.
- After the first usable public release, introduce Leet2Git to GitHub through the [Developer Program integration contact form](https://github.com/contact?form%5Bsubject%5D=New+GitHub+Integration).
