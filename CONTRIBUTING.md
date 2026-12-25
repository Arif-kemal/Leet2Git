# Contributing to Leet2Git

Welcome! A clearer message, a small test, or a bug report can make someone's first sync easier. Our [Code of Conduct](CODE_OF_CONDUCT.md) explains how we work together.

## Try a capture locally

You can try this with the bundled samples without signing in, running a server, or sending code to GitHub.

1. Open your copy of the project in Chrome. Go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the folder containing `manifest.json`.
2. Copy the Leet2Git extension ID. Open `chrome-extension://<extension-id>/dev/capture-session.html` in a new tab, replacing `<extension-id>` with your ID.
3. On **Palindrome Number**, press **Alt+G** once. Under **View**, choose the first **Accepted** result. The cat should show **1**.
4. Switch to **Description** and reopen the same result. The count should stay at **1**. Choose the other **Accepted** result. The count should reach **2** because the submissions have different IDs, even though the code is identical.

## Share a fix

For security concerns, including code sent to the wrong repository, [report the problem privately](SECURITY.md).

- [Report a bug or suggest a feature](https://github.com/Leet2Git-Community/Leet2Git/issues/new/choose). For questions or bigger ideas, let's talk in [Discussions](https://github.com/Leet2Git-Community/Leet2Git/discussions).
- Fork the repository, clone your fork, and make one focused change. Use the existing style and add a test if you change behavior.
- From the project root, run the tests with Node.js 24 or later. They use mocked network requests and need no credentials.

```sh
node --test tests/*.test.mjs
```

Open a pull request against `Leet2Git-Community/Leet2Git` on `main`. Tell us what changed and how you tested it. Use sample data in reports and screenshots. Keep tokens, cookies, and private code out of issues and pull requests.

GitHub Actions runs the same tests on pull requests to `main` and on pushes to `main`. If a test fails, open the **Checks** tab on your pull request and expand **Run tests** to see what happened.
