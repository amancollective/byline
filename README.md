<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/byline-logo-on-dark.svg">
    <img src="assets/brand/byline-logo.svg" alt="Byline" width="260">
  </picture>
</p>

<p align="center"><b>Post on LinkedIn every week, in your own voice.</b><br>Byline turns your notes and voice memos into drafts that sound like you (with your own OpenAI key), and posts the ones you approve on a weekly schedule through LinkedIn's own sharing access. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/byline/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#connect-linkedin">Connect LinkedIn</a>
</p>

![Byline with a made-up founder's week: three ideas on the left, one of them a voice memo, and an approved post about a first engineering hire, with a preview of how it looks on LinkedIn and a button to schedule it for Tuesday at 8:30 AM.](docs/example.png)

## What it does

Most founders know posting every week would help, and most have the ideas. What's missing is the hour it takes to turn a thought into a post. Byline does the first draft and the remembering, and you decide what goes out.

- **Ideas, any way you like.** Type a thought, paste a link, or upload a voice memo from your phone. Byline turns a memo into text with OpenAI's transcription.
- **Drafts in your voice.** Paste a few posts you've written and Byline learns how you write: sentence length, how you open, whether you use emoji. Drafts follow that, stay under LinkedIn's limit, and only use facts from your idea.
- **Quick rewrites.** Sharper opening, shorter, plainer words, end with a question, or fix spelling. Undo puts the last version back.
- **Your week.** Pick the times you like to post (Tuesday 8:30 and Thursday 9:00 to start with, in your own time zone). Approved posts go into the next free time, or any time you choose.
- **Nothing posts without you.** A post goes to LinkedIn only after you approve it. Editing an approved or scheduled post sends it back to draft.
- **Monthly limit.** Byline stops at the number of AI calls you set each month (300 to start with), so a mistake can't run up a bill.

[Try the demo](https://amancollective.github.io/byline/app/) with a made-up founder's week. Nothing is sent anywhere in the demo.

**What it doesn't do.** Byline posts text only, to your own profile, not to company pages. It doesn't comment, like, send messages or read your feed. It posts only while it's running, so a post due while your computer is off goes out when Byline starts again (or host it on a server).

## Install it

You need:

- **An OpenAI key** for drafts and voice memos, from [platform.openai.com](https://platform.openai.com). Check OpenAI's site for prices. Without one, you can still write posts yourself and schedule them.
- **Your own LinkedIn app** so Byline can post for you. It's free and takes about five minutes; see [Connect LinkedIn](#connect-linkedin).

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Paste your OpenAI key when Render asks for `BYLINE_OPENAI_KEY` (or leave it empty and enter it in **Settings**). Once it's running, set `BYLINE_PUBLIC_URL` to the address Render gave you, such as `https://byline-abcd.onrender.com`. Your posts are kept on a disk, which needs one of Render's paid plans. Sign in with the `BYLINE_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t byline .
docker run -d -p 8080:8080 -v byline-data:/data \
  -e BYLINE_PASSWORD='choose-a-long-password' \
  -e BYLINE_PUBLIC_URL='https://byline.your-site.com' \
  byline
```

**On your own computer:** you need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/amancollective/byline.git
cd byline
npm start
```

Open [http://localhost:8080](http://localhost:8080). Byline has nothing else to install.

## Connect LinkedIn

LinkedIn lets people post through their own app, so each Byline has its own. You make it once:

1. Go to [linkedin.com/developers](https://www.linkedin.com/developers/apps) and choose **Create app**. LinkedIn asks for a company page to link it to; any page you manage works.
2. On the app's **Products** tab, add **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn**.
3. On the **Auth** tab, add this redirect URL, with your own address in front: `https://your-byline-address/auth/linkedin/callback`. On your own computer it's `http://localhost:8080/auth/linkedin/callback`. Byline's **Settings** shows the exact one to copy.
4. Copy the **Client ID** and **Client Secret** from the Auth tab into Byline's **Settings**, then choose **Connect LinkedIn**.

Byline asks LinkedIn for your name and the right to post as you, and nothing else. LinkedIn ends the connection after about two months; Settings shows the date, and you choose **Connect LinkedIn** again when it's near. If it ends with posts scheduled, they show as **Didn't post**; connect again, then approve them again.

## Settings

| Setting | What it does |
| --- | --- |
| `BYLINE_PASSWORD` | The password. Needed on any server. Without it, Byline only answers on the computer it runs on. |
| `BYLINE_PUBLIC_URL` | The address people use to reach Byline, such as `https://byline.your-site.com`. LinkedIn sends you back here after connecting. |
| `BYLINE_OPENAI_KEY` | Optional. Your OpenAI key, instead of entering it in the app. |
| `BYLINE_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `BYLINE_DATA_DIR` | Where posts and settings are kept. Default `./data`. |
| `BYLINE_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

In the app's **Settings** you also choose your time zone, your posting times, the AI model and the monthly limit. Keys and the LinkedIn connection are kept in `config.json` in the data folder, readable only by the account running Byline, and are never sent to the browser.

## How it works

1. **Ideas.** Typed ideas are kept as they are. A voice memo is sent to OpenAI's transcription (`whisper-1`) and kept as text.
2. **Drafts.** Your idea, your sample posts and the style notes go to OpenAI with rules: only facts from the idea, no made-up numbers or stories, no hashtags or emoji unless your samples use them, under 1,300 characters so the post reads well before "see more".
3. **Posting.** Every 30 seconds Byline checks for posts that are due and sends each one to LinkedIn's sharing API as you. It marks a post as sending first, so a restart can't post it twice; a post that was mid-send when Byline stopped is marked **Check LinkedIn** for you to look at.

## Making changes

```bash
npm test     # scheduling across time zones and clock changes, drafts and LinkedIn (pretend OpenAI and LinkedIn), and sign-in
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Byline is made by **Aman Dudeja**. If you'd like it set up for you, or a fractional CFO to look at the numbers behind your business, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Byline is released under the [GNU Affero General Public Licence v3.0](LICENSE). You can use it and change it for free. If you change it and offer it to other people as a hosted service, you must share your changes under the same licence. We chose the AGPL because a tool that holds people's LinkedIn access should stay open to the people using it, even when someone else runs it for them.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The founder, posts and pictures in the demo are made up. LinkedIn and OpenAI are trademarks of their owners, and Byline isn't connected with them. The Byline name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome, especially from people who post every week. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
