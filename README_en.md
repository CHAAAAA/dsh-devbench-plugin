# DSH DevBench

**dsh-devbench-plugin** is a project and engineering management plugin for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH). Using DSH workspaces as its project source, it brings requirements, project documents, Git commits, AI-generated commit messages, code reviews, background tasks, and weekly reports together into one sidebar workbench.

[中文版](README.md)

| Item | Value |
| --- | --- |
| Package | `dsh-devbench-plugin` |
| Version | **1.1.0** |
| DSH compatibility | `>=0.3.0-rc.1 <0.4.0-0` |
| Node.js | >= 24.9.0 |
| License | MIT |

## Features

- **Project workbench**: a master-detail layout (project tree, detail) with Overview, Requirements, Documents, Commits, Reviews, and Tasks tabs, plus breadcrumbs and view history.
- **Session sidebar**: inside a project session, click the dropdown arrow next to the **Open requirement** button in the session header and choose **Open DevBench**, or click the DevBench card on the right sidebar's guide page to open the current session's project in the right sidebar (the same content as the workbench's right side: Overview, Requirements, Documents, Commits, Reviews, Tasks). A button switches back to the full workbench, and the right sidebar layout is remembered per session (on older DSH versions without the right sidebar, that menu entry opens the full DevBench workbench instead). Sessions that cannot be mapped to a project (subagent or ungrouped sessions) show an explicit empty state. **Settings → Interface** offers **Auto-open the DevBench sidebar in project sessions** (off by default, at most once per session).
- **Requirements**: Markdown requirements per workspace with title, status, body, attachment files, related sessions, and related commits. The list supports title and full-text search (full-text matches show a body snippet), draft recovery, an unsaved-changes guard, and save conflict handling. **Discuss requirement** creates a linked session for a requirement so you can clarify it with the Agent and let the Agent update the body directly; the discussion prompt template is configurable in Settings.
- **Project documents**: every project has a **Documents** tab for simple notes such as release procedures or reusable prompts. Documents are stored as Markdown files in the `.documents/` directory of the project's directory inside the requirements root directory, so they never enter the project repository. The list shows titles only and supports title and full-text search; editing uses the same Markdown editor with live preview as requirements.
- **Markdown preview**: requirement bodies, project documents, code reviews, and weekly reports render headings, lists, quotes, code blocks, links, and GFM tables (with left, center, or right alignment).
- **Requirement favorites**: star a requirement from the list or the detail view and turn on **Favorites only** to filter the list.
- **Requirement execution**: create a session from a requirement with a templated prompt, then automatically link and open it on success; show an error if creation fails. Turn on **Run in an isolated worktree** to have DSH's native `enter_worktree` capability create and enter one.
- **Custom commands**: define slash commands in Settings as separator-delimited blocks of `[name]`, `[desc]` and `[prompt]`; after saving, typing `/` in the composer turns the prompt into a user message for the current session's agent.
- **AI commits**: a background agent drafts a Conventional Commit message (Chinese by default); review the preview before committing. Nothing is pushed automatically, and the commit prompt template is configurable in Settings.
- **Git operations**: the project Overview lists uncommitted changes and supports manual commits, pull (`--ff-only`), and push (with upstream setup).
- **Code reviews**: review any commit (full commit message, changed-file tree, and per-file diff) or the current uncommitted changes; review files are written to `.dsh-reviews/`.
- **Task center**: status, cancel, retry, and open session for commit, review, and requirement tasks. Invalid task fields report tasks as unavailable while preserving the original file; missing or `null` optional fields in older records remain supported.
- **Home and weekly reports**: recent and unfinished tasks across projects, a locally generated weekly report, and an overview of the MCP services in the current DSH profile.
- **Version check and upgrade**: when the plugin starts, it checks the latest version on npm. A newer release adds an upgrade button in the top-right corner of the plugin page; clicking it installs the latest version through the current DSH profile's package manager, and a DSH restart activates it. The **About plugin** panel on the home page shows the current version, latest version, upgrade status, and project URL.
- **MCP service management**: view, add, edit, enable or disable, and remove MCP entries of the current DSH profile. Writes go to that profile's `cordis.patch.yml` with an automatic backup, and suspected secrets are masked.
- **Session linking**: the session header has a single **Open requirement** button: click it to open the requirement linked to the current session (or the picker when none is linked); the caret menu offers **Organize as requirement** (turn the current session content into a new requirement in the selected project's requirement folder; the organize prompt template is configurable in Settings) and **Open DevBench**.
- **Agent tools**: seven tools (`requirement_read/update/list/create`, `project_commit_propose/git_show/review_write`) that let agents read and write requirements, create requirements from a session summary, commit messages, and reviews.

## Installation

### DSH plugin page (recommended)

1. Open the DSH **Plugins** page (in some versions it is under **Settings → Plugins**).
2. Click **Add plugin**.
3. Enter the package name and exact version: `dsh-devbench-plugin@1.1.0`.
4. Wait for the installation to finish, then click **Enable**.
5. If prompted to restart, fully quit and reopen DSH (do not just close the window).

### CLI

```sh
dsh plugin --profile web add dsh-devbench-plugin@1.1.0
```

### Offline tarball

Install a release tarball by its absolute path:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-devbench-plugin-1.1.0.tgz
```

Keep the tarball file: the profile dependency records its `file:` absolute path.

## Version and upgrades

- When the plugin starts (and whenever the plugin page is opened) it asks npm for the latest `dsh-devbench-plugin` version. The answer is cached for 30 minutes, and the **About plugin** panel on the home page offers a manual **Check for updates** action.
- When a newer version exists, the top-right corner of the plugin page shows an **Upgrade to vX** button. After confirmation the launcher-provided package manager runs `add <name>@<version> --save-exact` in the current DSH profile directory without unloading the running plugin; restart DSH afterwards to activate the new version.
- A local development copy installed with `link:` cannot upgrade itself (the button is disabled and names the development mode). Install from npm instead to use this feature.
- When automatic upgrading is unavailable (for example the host exposes no profile directory or package manager), the upgrade button is disabled and the UI explains why. Upgrading only changes the current DSH profile's dependencies and leaves other profiles untouched.

## First use

1. Open **Settings → Requirements root directory** and select or create the directory that stores requirement and document data.
2. Open **DevBench** in the sidebar, add a local Git repository as a project, and start working in its tabs.
3. Afterwards, inside a project session, open that project's workbench from the **Open DevBench** entry in the session header dropdown or the DevBench card on the right sidebar; turn on the switch under **Settings → Interface** if you want it to open automatically.

## Custom commands

Under **Settings → Custom commands**, each command is one block, and blocks are separated by a line of at least four `-`:

```text
-------
[name]: review
[desc]: Check in review format
[prompt]: Check the current uncommitted changes in the DevBench review format
-------
[name]: deploy
[desc]: Deployment notes
[prompt]: Explain the deployment steps for this project:
  1. Build
  2. Publish {input}
```

- A block holds all three lines in fixed order: `[name]:` → `[desc]:` → `[prompt]:`. Label lines may be indented, and leading/trailing whitespace is ignored; a missing, repeated, out-of-order or unknown label reports an error with its line.
- `[name]` and `[desc]` values must stay on one line. The `[prompt]` value starts after its colon and runs to the next separator or the end of the text, keeping its line breaks and blank lines.
- A prompt cannot contain a line of four or more `-` (that is a block separator), nor a `[name]:`-style label line (that reports a missing separator, instead of swallowing the next command).
- The separator before the first command is optional, and blank lines at the start or end are ignored; `---` (exactly three) is not a separator.
- `name` starts with a lowercase letter and contains only `a-z`, `0-9`, `_` or `-`; non-ASCII names are not supported (put that text in `[desc]`); it must not match a built-in DSH command (`goal`, `plan`, `feedback`, `compact`, `permission`, `export`, `file`, `model`); at most 50 commands.
- The old one-line form (`name | description | prompt`) and the continuation-line form are no longer supported; rewrite them as blocks.
- No restart needed: type `/` in the composer to see the commands.
- Picking a command from the `/` menu does not submit it: the composer is filled with `/name `, you can keep typing, and only Enter sends it. You can also type `/name args` directly and press Enter.
- The prompt is sent to the current session's agent as one user message: `{input}` in the prompt is replaced by the text typed after the command; without `{input}`, that text is appended to the prompt.
- Commands are global (every session, not per project). The command line and its result stay in the session log and never enter model history; the expanded user message does.

## Worktrees

- The Worktrees tab lists every Git worktree read-only: kind (main checkout / worktree), directory, branch, HEAD, last commit subject and time, uncommitted change count, and locked, prunable, or missing state. A non-Git or unavailable project shows an empty state.
- Each row shows the complete directory and offers **Open directory** (the OS file manager) and **iTerm** (opens iTerm in that directory; shown only when iTerm is detected).
- **New session** on a row creates a DSH session whose working directory is that worktree; the Host then verifies and pins the session directory to it, so the session reads, edits, and runs commands there. Worktrees inside the project directory map to the project; old plugin worktrees outside it may appear ungrouped in DSH's session list.
- **New worktree** never runs `git worktree add`: the plugin opens a session and sends an instruction that DSH's `enter_worktree` tool executes (under `.agents/worktrees/` in the repository, with DSH naming the branch and directory; a base branch and name can be given). The tool comes from DSH's change request and worktree capability; when it is unavailable the Agent explains that creation is impossible and stops.
- **Run in an isolated worktree** on a requirement is the same preference: the execution prompt asks the Agent to create and enter a worktree first.
- Removing or cleaning worktrees, reviewing, committing, and pushing stay outside the plugin: use DSH's worktree and changes panels, or ask the Agent. DSH reclaims a clean worktree when its session is archived and keeps the branch.
- `~/.dsh-devbench/worktrees/` checkouts created before the upgrade appear in the tab while Git still registers them; the plugin never deletes them or manages their lifecycle. Clean them with `git worktree remove <path>` and delete branches with `git branch -d`.

## Development and collaboration

The source code is TypeScript. Development requires Node.js >= 24.9.0 and `npm ci` (which builds `dist/` automatically). After changing host code, run `npm run build` and restart DSH; after changing client code, run `npm run build` and refresh the browser.

Development, testing, and release conventions are documented in [AGENTS.md](AGENTS.md).

HTTP requests and responses share DTO types, and the client retains the host React library's official Hook types. UI tests use React, ReactDOM, and happy-dom with DOM events and mocked API responses; test dependencies are excluded from release artifacts.

`npm run typecheck` checks Host, Client, and test environments separately; CI covers Node.js 24.9.0 and 24. To prepare a local release, run `npm run check`, `npm run release:pack -- --skip-build`, `npm run release:smoke`, and `npm run release:publish` in order. The last command validates and previews the existing tested tarball by default; only an explicit `-- --yes` enables publishing checks and uploads it. Repack and verify again after changing the artifact.

Alternatively, push a `v<version>` tag matching the package version to publish through CI. Choose either local or CI publishing: do not push a release tag after publishing the same version locally.

## License

[MIT](LICENSE) © DSH DevBench Plugin contributors
