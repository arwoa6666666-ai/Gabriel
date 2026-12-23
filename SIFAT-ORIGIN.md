# Sifat Goat Bot integration

- Upstream repository: https://github.com/cybersifat050/sifat-goat-bot
- Pinned source commit: 1b8c799814424cd2b6fdfb8416a1273565a89216
- Upstream command and event files are kept; command disabling uses the native configCommands.json commandUnload filename list understood by Sifat's loader.
- Each panel session gets its own persistent source copy, account.txt, config.json, configCommands.json and SQLite data folder under /data/sifat-sessions/<session-id>.
- Sifat runs in a separate Node.js 20 child process; the control panel remains on Node.js 24. Sifat's own HTTP index.js listener is not started, avoiding a port conflict.
- Facebook session data, upstream developer IDs, OAuth values and embedded service API credentials are stripped from the image source. Google Drive helpers are optional and no longer terminate the bot when OAuth is absent; configure SIFAT_GMAIL_* variables only if those commands are needed. Other optional service keys can be injected through Railway variables.
- Panel developer IDs populate Sifat's adminBot list and adminOnly gate. Add at least one developer ID per session before commands can run.
- In-panel Messenger conversation browsing and message sending are not connected in this integration. Use Messenger itself for conversations and the panel for session/command management.

Upstream attribution and licensing remain with the original Sifat/Goat Bot authors.
