# Tokenmaxxing

**English** · [Français](README.fr.md)

A [Paseo](https://paseo.sh) plugin that resumes your Claude Code sessions when a quota has stopped them. At the reset, each one receives "continue" and picks up where it left off, without you being there.

## What it does

1. A Claude Code session in Paseo stops on "You've hit your 5-hour limit · resets 12:50pm (UTC)".
2. The plugin notes it as waiting, with the time of the reset. The note is kept on the agent, so it survives a restart of the daemon.
3. Within 90 seconds of the reset, every waiting session receives "continue", all at once.
4. If there is still no credit, the session waits for the next reset. When no reset can be found, the plugin tries again every 30 minutes, 12 times at most.

It works for the 5-hour limit, the weekly limit and the limit of a model. Claude Code only so far: Codex and Antigravity are planned.

## Before you install it

- **It spends your credit while you are away.** Every session stopped by a quota is resumed, and several at once use up a new window quickly.
- **It resumes sessions as they are.** One that runs without asking for permissions goes back to work with nobody watching.
- **It runs without a sandbox, with your rights,** like every Paseo plugin.

What it never does: send anything other than the fixed text "continue", change the mode or the permissions of an agent, interrupt a turn, or resume a session that stopped for another reason. Its log and its notes hold no account name and no token.

## Install

You need Paseo 0.22.4 or later, git and npm. Tested on Linux only so far. On each machine that runs a Paseo daemon:

```bash
paseo plugin install github:alferann/tokenmaxxing
```

There is nothing to set. Each daemon resumes its own agents only.

```bash
paseo plugin ls                    # is it running?
paseo plugin logs tokenmaxxing     # who is waiting, until when, who was resumed
paseo plugin update tokenmaxxing   # get the latest version
paseo plugin disable tokenmaxxing  # stop resuming
```

## Keeping a session from being resumed

Archive it. Closing it is only enough within 55 minutes of the stop: after that, Paseo closes idle sessions by itself and the plugin cannot tell the difference.

If you write to a waiting session yourself, the plugin forgets its wait and leaves it to you, unless it hits the limit again.

## Limits

- If your daemon has a password or listens on a Unix socket, the plugin cannot open its own connection to it. Sessions in a workspace without a project are then not resumed, and after a restart the others wait until an agent is active again.
- Short-lived limits (too many requests) and spending caps are left alone: no reset is about to lift them. So are the background agents that Paseo hides from its lists.

## Under the hood

The code is in [`server/`](server), TypeScript without a build step; the plugin depends on the Paseo client and zod. To run the tests, with Node 24:

```bash
npm install
npm test
```

The project follows [Azimut](https://github.com/alferann/azimut): what is planned is in [`roadmap.toml`](roadmap.toml), and why it works this way in [`roadmap/claude_resume.md`](roadmap/claude_resume.md), in French.

## License

[CC BY-NC 4.0](LICENSE): reuse and change it freely, with attribution, but not for commercial purposes.
