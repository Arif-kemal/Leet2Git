# Leet2Git security policy

## Report a security issue privately

If Leet2Git sends code to the wrong repository, exposes a token, or shares private data unexpectedly, please [open a private report on GitHub](https://github.com/Leet2Git-Community/Leet2Git/security/advisories/new). You can also open **Security and quality** and choose **Report a vulnerability**.

If you're unsure whether something is a security issue, use the private form. Please keep the details out of public issues, discussions, and pull requests.

## What to include

- Your browser and extension versions, or the commit you tested.
- What you did, what you expected, and what happened.
- Who could be affected and what data might be at risk.

Use sample code and names like `repo-a` and `repo-b`. Only test with accounts and repositories you control. If you see someone else's data, stop and report what you observed.

Even in a private report, leave out tokens, cookies, sign-in links, authorization codes, and private solutions. Remove personal details from screenshots and logs.

## If you exposed a token

Revoke the exposed credential with its provider right away. If it's a GitHub token issued to Leet2Git, [revoke the app's authorization on GitHub](https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps). **Disconnect locally** leaves that authorization in place.

## How we handle reports

Leet2Git is in development. We focus on the current code on `main`, including the extension and the sign-in Worker. If you found a problem in an older version, please include that version in your report.

We'll review the report privately, try to reproduce the problem with sample data, and follow up in the report. Please give us time to investigate and coordinate a fix before sharing details publicly.
