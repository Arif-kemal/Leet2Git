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

### GitHub authentication

- Phase 3.6.0 evaluated silent OAuth authorization in Chrome. Phase 3.6.1 added internal token lifecycle validation and rotation coordination. [Probe observations](SILENT-AUTHENTICATION.md#observations) · [Token lifecycle](TOKEN-LIFECYCLE.md)
- Phase 3.6.2 adds opt-in restoration for the last interactively verified account when the popup finds no usable session. Credentials remain in trusted browser session storage. The owner's live probe observations and the pending signed-out, disconnect, and synchronization checks are recorded in the [Chrome walkthrough](AUTHENTICATION.md#test-automatic-restoration-in-chrome).
- Future work includes the minimal stateless Cloudflare Worker for OAuth with PKCE, a production review of refresh and revocation, and a separate evaluation of whether queue events should initiate restoration.

## Submission management

Synchronize each problem and language independently. Retain the newest accepted submission when one exists and the newest completed failure otherwise. Track the latest outcome and latest unsuccessful outcome separately from the retained solution. Sort by the UTC submission timestamp first. For equal timestamps, order IDs lexicographically as a stable tie-breaker. The ID order carries no timing information.

Manage problem files through versioned `.leet2git.json` metadata and verify their content hashes before updating. Preserve unmanaged files and the previous development sample as existing repository content. Each update uses one commit for all changed managed files.

## Personal learning notes

Personal learning notes are off by default. In the unpacked development popup, enable them for the test repository to open the selected sample problem's `NOTES.md` in GitHub's file editor. The browser remembers the preference for each GitHub account and repository across restarts. Turning off the feature hides the shortcut and leaves saved notes in GitHub. Synchronization preserves the file and keeps the existing README and metadata formats. [Chrome walkthrough](AUTHENTICATION.md#test-personal-learning-notes-in-chrome)

### Suggested copy for future onboarding and promotional pages

> Turn on personal learning notes to keep a Markdown file alongside each problem in your GitHub repository. Open it from Leet2Git and use GitHub's editor to record what worked or what to try next. You can turn off the shortcut at any time and keep every note you've saved.

## Personal statistics

Offer opt-in statistics for verified submissions observed locally while collection is enabled. Show unique attempted and solved problems separately from submission counts, along with outcomes, languages, difficulty, activity, and progress toward a first accepted submission. Development samples have a separate preference and view. [Chrome walkthrough](AUTHENTICATION.md#test-personal-statistics-in-chrome)

## Repository README index

Offer automatic indexing as a per-account, per-repository opt-in. Use verified problem metadata to group solutions by difficulty and order them by numeric problem ID. Count development samples separately. Publish a changed index with the submission files in the same commit and preserve personal README content. See the [manual verification and recovery instructions](AUTHENTICATION.md#test-readme-indexing-in-chrome).

## Persistent synchronization queue

Save validated submissions locally before attempting GitHub writes. Process eligible entries in FIFO order for their original account and selected repository. Use bounded retries and verify ambiguous branch updates before another write. Keep blocked work available for review and remove confirmed entries. [Queue limits and Chrome walkthrough](AUTHENTICATION.md#test-the-persistent-queue-in-chrome)

Reuse bounded, verified Git objects in worker memory while keeping write authorization and branch checks fresh. [Synchronization benchmark](PERFORMANCE.md)

Persist automatic pause per account and repository. Allow a bounded **Sync now** pass and deliberate retries through the same queue, with GitHub cooldowns and publication verification intact. [Chrome walkthrough](AUTHENTICATION.md#test-pause-resume-and-sync-now-in-chrome)

## Future community contributions

- In-extension learning notes editor
- Customizable charts
- Topic-based organization and statistics
- AI-assisted learning recommendations
- Statistics import and export
- Advanced learning progress analysis

## Release checklist

### Before inviting beta testers

- [ ] Build a clean ZIP with the manifest at the root. Remove the sample selector, actions and fixtures together with their imports. Load the ZIP contents in a fresh Chrome profile and check that the service worker starts. Keep recovery for pending queue entries.
- [ ] Confirm the release extension ID, GitHub callback and Worker origin agree. Check that a second GitHub account can install the app for just one private test repository.
- [ ] Deploy the reviewed sign-in Worker separately and verify the active version and both rate limits. Test sign-in from a shared network.
- [ ] In **Workers & Pages**, record the account's **Requests today**. Under **leet2git-auth → Metrics**, check invocations, HTTP 429 and 5xx responses before and after sign-in and a sync with a valid session. Investigate repeated requests while idle. A rate-limited request can still count toward the [daily allowance](https://developers.cloudflare.com/workers/platform/limits/).
- [ ] Verify a real GitHub commit from a fresh install. Try Accepted, Wrong Answer, folded code, the same submission twice, an offline retry and a repository switch. Check both the resulting files and the queue.
- [ ] Invite a few testers through [Discussions](https://github.com/Leet2Git-Community/Leet2Git/discussions). Link the setup guide, bug form and [private reporting instructions](../SECURITY.md). Ask for feedback without private solutions or credentials.

### Before public release

- [ ] Check the [privacy policy](../PRIVACY.md) against the packaged version and the deployed Worker. Link it in the store dashboard and explain each permission and data use.
- [ ] Confirm permission to distribute all artwork or replace it. Add a short manifest description, icons including 128 × 128, and screenshots of the release build with sample data.
- [ ] Update the installation guide, list known limitations and provide reviewer test steps. Run the tests and repeat the first sync with the final package.

After the first usable public release, introduce Leet2Git to GitHub through the [Developer Program integration contact form](https://github.com/contact?form%5Bsubject%5D=New+GitHub+Integration).
