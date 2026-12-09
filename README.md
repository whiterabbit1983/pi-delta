# Delta for Pi

An unofficial, text-only port of the shared conversation workflow from [Delta for Claude Code](https://github.com/zed-industries/delta-claude) to the [Pi coding agent](https://pi.dev). Two people can keep using their own Pi terminals while viewing the same Delta thread. This is an initial implementation, not a feature-complete replacement for the Claude plugin.

## Try it

Requires Pi (tested with 1.7.0), a signed-in Delta app, and the **delta.dev** CLI on `PATH` (not the Git diff viewer of the same name). `delta thread contract --json` should report the supported recording contract. The extension never downloads a CLI or changes accounts.

```sh
pi install git:github.com/whiterabbit1983/delta-pi
```

Restart Pi or use `/reload`. To try a checkout without installing: `pi -e ./extension.ts` from this directory.

1. In your interactive Pi session, run `/delta-share colleague@example.com`. Confirm to create a fresh thread and invite that person. Send them the returned Delta link.
2. In their own Pi terminal, your colleague runs `/delta-join <link>` and confirms. The account must have access to the thread.
3. Wait for **Delta: sharing text** before sending a prompt. A widget above the editor shows the four latest thread messages (including your own), with author and a short preview. Remote messages are **display only**: they don't enter the model context, trigger a reply, or execute tools.
4. `/delta-leave` disconnects and stops sending messages. It doesn't delete the thread or revoke invitations. To reconnect, use `/delta-join <link>`.

## Comments

Comments delivered by Delta appear below the latest messages. Run `/delta-comments` to choose a comment and read its text, quoted passage or file/line excerpt, author(s), and reply context. Initial snapshot, live updates and removals are handled; the two latest rows appear in the widget and the browser holds up to 500 per connection. Long bodies and excerpts are capped for terminal display. Comments never enter the prompt or trigger an agent turn.

To **write a native Delta comment or reply**, run `/delta-comment` to open the connected thread in the Delta app and select the passage there. Delta CLI 0.31.3 exposes a comment watch stream but no public thread-comment write command. Typing in the Pi prompt is not a substitute for commenting.

## What is and isn't shared

Only subsequent finalized user/assistant **text** is recorded. That text can itself contain confidential data, including code. Earlier history, tool calls/results, reasoning blocks, attachments, and files are not uploaded by the extension. There is no background sharing on install, startup or resume. A disconnect stops recording; messages missed while offline are not replayed. Keep the link before leaving. Each participant uses their own agent and working directory: share code via Git separately.

Not yet implemented: Delta checkout mounting/sync, subthreads, turn ownership, tool recording, persistent outbox/reconnection, or the upstream management and installer commands.

## Development and verification

Runtime modules and tests are TypeScript; Pi loads the extension directly without a build. On Node.js 24+, run `npm ci`, `npm run typecheck`, and `npm test` (built-in TypeScript stripping). Tests run a substitute Delta executable on Linux/macOS, exercise share/join/watch/append/leave, and check the text export and display boundary. The package has also been smoke-loaded via Pi RPC. These checks do **not** verify the Delta cloud service. The real CLI tested (0.31.3) parses `--source pi`; end-to-end recording and sharing still need a signed-in two-account test. Use synthetic messages for the first test and check both terminals, the author labels, and that nothing after `/delta-leave` is shared.

License: GNU AGPL v3 (see [LICENSE](LICENSE)). Not affiliated with Delta or Pi.
