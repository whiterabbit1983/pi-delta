# pi-delta

Share a Delta conversation from the [Pi coding agent](https://pi.dev). Each participant uses their own Pi terminal, agent, and working directory. This is an unofficial, text-only port of [Delta for Claude Code](https://github.com/zed-industries/delta-claude).

## Installation

You'll need Pi, a signed-in Delta app, and the CLI from **delta.dev** on your `PATH`. To check that you have the right `delta` executable, run `delta thread contract --json`.

```sh
pi install npm:pi-delta
```

Restart Pi or run `/reload` to load the extension.

## Share a conversation

1. Run `/delta-share colleague@example.com` in Pi. Confirm the invitation, then send your colleague the Delta link.
2. Your colleague runs `/delta-join <link>` in their Pi terminal and confirms. Their Delta account needs access to the thread.
3. Wait for **Delta: sharing text** before sending a prompt. The widget above the editor shows the four latest thread messages with their authors.
4. Save the link if you want to rejoin later. Run `/delta-leave` to stop sharing. The thread and invitations stay active, and you can reconnect with `/delta-join <link>`.

## What gets shared

While connected, the extension sends the text of each completed user message and assistant reply to the Delta thread. Anyone with access to the thread can read that text, including any code or confidential information it contains.

Earlier conversation history, tool calls and results, reasoning blocks, attachments, and files stay local. Sharing stops on disconnect. Rejoining does not upload messages from the offline period. Incoming messages and comments appear in Pi without entering your agent's context, triggering a reply, or running tools.

## Comments

Comments appear inline in the Pi transcript with the author's name and the quoted passage or file excerpt. When you join, Pi shows up to two recent comments. New comments and replies appear as they arrive.

Use `/delta-comments` to browse up to 500 cached comments while connected. Use `/delta-comment` to open the thread in the Delta app and comment on a passage or reply. Comment bodies are only visible in Pi while you're connected to that thread.

## License

[GNU AGPL v3](LICENSE).
