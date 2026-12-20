# Contributing to Byline

Thanks for helping. Byline posts under a real person's name. Changes that keep them in charge (nothing posts without their approval, and drafts sound like them, not like a machine) are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Byline uses only what comes with Node.

```bash
npm run dev     # the app at http://localhost:8080
npm test        # run the tests (they use a pretend LinkedIn and OpenAI)
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the app, its API, connecting LinkedIn, and the clock that posts on schedule. |
| `src/linkedin.js` | Connects your LinkedIn account and shares posts through LinkedIn's Share on LinkedIn access. |
| `src/writer.js` | Drafts and rewrites posts, learns your style and transcribes voice memos with your OpenAI key. |
| `src/schedule.js` | Weekly posting slots in your time zone, and the next free one. |
| `src/store.js` | Ideas, posts, settings and your LinkedIn connection, kept in the data folder. |
| `site/app/` | The app: ideas, drafts, the week and settings. Also the demo. |
| `test/` | Tests using Node's built-in test runner and pretend LinkedIn and OpenAI services. |

## Guidelines

- **Nothing posts without approval.** A post goes out only if the person approved it, and any change sends it back to draft.
- **Their voice, not ours.** Drafts follow the person's own examples. No hype words, emoji or hashtags they don't use.
- **Your keys, your limit.** Calls to OpenAI use the owner's key and stop at the monthly limit.
- **No dependencies.** The server uses only Node; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
