# RepoWiki

Paste a public GitHub repo and get a map of it: the parts, how they connect, and which files to read first. Then ask questions about the code.

**[Try it live](https://repowiki.premjethwa.workers.dev)** with any public repo. No account needed. The free AI has a daily limit; once it is used up, the page still shows the repo's folders, commands and main files.

## How it works

1. The page asks GitHub for the repo's file list. This runs in the visitor's browser, so everybody uses their own GitHub allowance (60 lookups an hour, two per repo).
2. The page picks up to 16 files worth reading, such as the readme, the manifest and the entry points. For a question it picks up to 18, and adds the files whose names match.
3. A [Cloudflare Worker](src/worker.js) downloads the start of each one from GitHub. For a question it looks much further, cuts every file into pieces and [ranks them with BM25](public/repo.js). Only the best pieces go to the AI.
4. An open model on Workers AI explains what it sees as JSON.
5. [The reply is checked](src/ai.js) against the real file list. A part, link or file that does not exist in the repo is dropped, and an answer that names a missing file says so.
6. The page draws the parts as [a metro map](public/map.js). It has no dependencies.

Paths, counts and commands never come from the AI. If the AI is unavailable, the page still shows those.

## Does it find the right code?

`npm run eval` checks that without any AI. There are 72 questions about six well-known repos, each with the line of code that answers it, written down before the first run. It counts how often that line is in what the AI is given.

| Questions | Same files for every question | One stretch per file (before) | Ranked pieces (now) |
| --- | --- | --- | --- |
| [Practice](evals/practice.json), used while improving it: Express, Flask, Gin | 10 of 36 | 21 of 36 | 33 of 36 |
| [Fresh](evals/fresh.json), never used for that: Requests, Axios, Cobra | 5 of 36 | 18 of 36 | 28 of 36 |

It says nothing about how well the AI then explains the code, only that it had the right code to explain.

## What keeps it free and safe

- Workers AI gives 10,000 neurons a day on the free plan. After that, AI calls fail until midnight UTC and nothing is billed.
- Each visitor gets 8 new guides and 25 questions a day, and 10 requests a minute. Finished guides are saved for 30 days, and opening a saved one uses no AI.
- The Worker reads files from GitHub itself instead of trusting text sent by the page. A saved guide belongs to one exact commit, file list, choice of files and description, so nobody can plant a false one for others.
- Text from repos and from the AI is only ever added to the page as text, and a strict Content Security Policy blocks everything else.
- Repo text is sent to the model as untrusted data. That lowers the risk of a repo steering its own guide, but can't remove it.

## Run it

You need Node.js 22 or later. There is nothing to install.

```bash
npm run dev     # http://localhost:4151
npm test
```

AI is off by default on your computer. To use any OpenAI-compatible server:

```bash
AI_URL=http://localhost:11434/v1 AI_MODEL=your-model npm run dev
```

## Put it online

In the Cloudflare dashboard, open **Workers & Pages**, create an application from your GitHub copy and keep the name `repowiki`. There is no build command. Storage is created on the first deploy, and no keys are needed.

MIT licence.
