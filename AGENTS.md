# Leet2Git development guidelines

- Review the relevant project files, current branch, and working tree before editing. Preserve the project structure, existing user changes, and MIT license.
- Write comments, documentation, interface text, and error messages in English.
- Start single-line comments with a lowercase letter immediately after `//` and omit the final period. Keep comments natural, friendly, and concise. Explain important decisions and complex logic. Use subtle humor sparingly.
- Use simple, descriptive names and consistent indentation. Follow the compact JavaScript style, as in `const response=await fetch(url);` and `if(!response.ok){`. Avoid extra spaces and blank lines while keeping the code readable.
- Prefer straightforward JavaScript and native browser and Node.js APIs. Keep abstractions and dependencies to a minimum. Get the maintainer's permission before installing system packages.
- Use focused tests with the native Node.js test runner. Mock network requests in automated tests so results are deterministic.
- Keep the extension event-driven and request only the browser permissions it needs. Avoid background polling and redundant API requests.
- Keep credentials out of source code and sensitive request headers out of logs and error messages.
