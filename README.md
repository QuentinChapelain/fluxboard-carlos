# Carlos, the local AI part of Fluxboard

[Fluxboard](https://fluxboard.co) turns UX studies into a readable analysis. The code does the calculations. Carlos, an open model installed on your computer, sorts the comments, gives columns readable names and suggests what could explain a gap.

This repository holds the code that talks to the model, so you can check what it receives and where it goes. The rest of Fluxboard is not open source.

## What you can check here

- **The address.** The model must be on your computer. Any other address, an Ollama cloud model or a redirection is refused: [`src/client.ts`](src/client.ts).
- **The question.** Your browser asks for access to your computer only after you click: [`src/connection.ts`](src/connection.ts).
- **The instructions.** Every instruction sent to the model is in the code, in French: [`src/sort-comments.ts`](src/sort-comments.ts), [`src/read-file.ts`](src/read-file.ts), [`src/name-columns.ts`](src/name-columns.ts) and [`src/write-leads.ts`](src/write-leads.ts).
- **The columns.** To read a file, the model gets the column names and up to four values of each (five when it only names the columns), except the columns whose header says they are a code (`id`, `ref`, `number`). A column of names or e-mails is therefore among them. It goes to the model on your computer, nowhere else: [`src/read-file.ts`](src/read-file.ts), [`src/name-columns.ts`](src/name-columns.ts).
- **The quotes.** A quote shown under a topic is a comment from your file, never a sentence from the model. The model only says under which topic each comment goes, and the code copies the comment: `buildSorting` in [`src/sort-comments.ts`](src/sort-comments.ts).
- **The leads.** Under a gap the code found, Carlos suggests a possible cause and what to check. This text is written by the model, unlike the figures. The model gets the file names, what the code found (with its figures), up to 12 comments of each group with a gap and up to 12 comments of other people, each cut at 240 characters. Each lead must point at a comment of the group. The code withdraws a lead that has no word of doubt (« pourrait », « peut-être »), one that adds a figure in digits, and one with a long quote it cannot find, between « » or double quotes. These checks are a filter, not a proof: a number in letters, a number that is also the name of a group, a short invented quote or a cause stated too firmly can pass. The code cannot tell whether the cause is the right one either. That is why each lead comes with something to check: `leadRequest` and `checkLeads` in [`src/write-leads.ts`](src/write-leads.ts).

The functions in `src/` are copied word for word from the application by a script. Only `src/types.ts` is written for this repository.

## What this repository does not show

The rest of the application is private. These leave your browser and go to a server:

- your account, your projects and one line per analysis in your list: title, type, score, number of rows, file names;
- the content of the slides, while a PowerPoint is made;
- a share link you create, as a copy encrypted in your browser;
- the address of your client's website, if you ask for its colours;
- a count of visits, by Vercel Analytics.

To see what leaves your browser, open its developer tools, Network tab, and run an analysis.

## Try it

You need Node.js 24, [Ollama](https://ollama.com) and a model:

```bash
ollama pull gemma4:12b
npm install
npm test
npm run bench -- --model gemma4:12b
```

The tests need no model. The bench sorts 38 comments we invented about a meal-kit service, then prints the topics and every comment under them. No answer from a real person is in this repository.

To try your own comments, write one per line in a text file and add its path at the end of the command. They stay on your computer.

## Contributing

Defects and ideas are welcome in the issues. Code from outside is not accepted for now: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Copyright (C) 2026 Quentin Chapelain. [AGPL-3.0-only](LICENSE). The names Fluxboard and Carlos, the logos and the photos are not covered.
