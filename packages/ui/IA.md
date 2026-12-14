# SpecKeel app: information architecture

Who: a reviewer (often non-technical, often on a phone) who approves what agents draft, and a project owner who also connects repos and agents.
The 80% screen: **Review** (the deck). Second: **Home** (what needs me). Everything else is occasional.

## Screens

Hash routes under `/app`. Header and bottom bar appear on every signed-in screen; sub-pages also get a back link to their parent (not browser history).

| Screen | Route | Holds | One primary action | Back to |
|---|---|---|---|---|
| Sign in | `#/` (signed out) | Logo, one line, link to the site | Sign in with GitHub | none |
| Projects | `#/projects` | One card per project: name, repo, your role, cards waiting | + New project | Home |
| New project | `#/new[/owner/repo]` | Pick a repo, install the app, create | Create project | Projects |
| **Home** | `#/` | What needs you, health strip, last 7 days, Browse all | Review N cards | none (tab) |
| **Review** | `#/review` | The swipe deck | Approve | none (tab) |
| **Map** | `#/map` | Parts and what belongs to them; link to the card legend | Open a card's map | none (tab) |
| **Insights** | `#/insights` | What you approve and send back, learned styles | Turn a style on | none (tab) |
| Browse | `#/browse` | Cards by kind, tags | Open a kind | Home |
| Kind / tag / status list | `#/k/X` `#/t/X` `#/s/X` | Cards in that group | Open a card | Browse |
| What the cards mean | `#/kinds` | Legend of kinds | none | Map |
| Card | `#/r/ID` | One record, history, comments | Approve / Decide / Send for review / Withdraw | previous screen or deck |
| Project settings | `#/project/settings` | Repository, Connect an agent, People, Agent tokens, Rules, Learned style | Copy the connect line | Home |
| Rule | `#/rule[/ID]` | Form: when / then / message | Save rule | Project settings |
| Use a token | `#/token` | Paste a token (CI, self-hosters), tokens saved here | Add token | Projects |
| Agent sign-in | `#/connect/ID` | Check the projects an agent may use | Allow | none |
| Agent connections | `#/connections` | Add or remove projects on a connection already installed | Save | Projects |
| Terminal sign-in | `#/cli/ID` | Allow `npx speckeel init` | Connect terminal | none |

## Navigation

- **Header (all sizes):** logo · **project switcher** (name + repo, chevron) · main nav (desktop only) · **avatar**.
- **Project switcher** (one native popover: a bottom sheet under 720px, a dropdown above): search, then each project with role and its waiting count, the current one ticked; then *Project settings* (owners, reviewers) and **+ New project**; then *All projects*.
- **Main nav, 4 destinations:** Home · Review (badge = cards waiting) · Map · Insights.
  - Desktop (≥ 720px): inline in the header.
  - Mobile: a bottom tab bar, thumb reach. Hidden on a card page that has its own action bar (a pushed screen, like iOS).
- **Avatar menu:** "Signed in as login" · Your projects · Agent connections · Help & docs · Take the tour · SpecKeel home site · Advanced: Use a token · Sign out.
- Browse lives inside Home ("Browse all"); the kinds legend inside Map and Browse.

## Where settings live (≤ 2 taps from anywhere)

Account things go in the avatar menu (who you are, sign out, tokens for CI). Project things go in Project settings, reached from the switcher. Nothing about tokens sits next to the connect instructions.

1. Repository: linked repo, sync status, Reinstall when the app was removed.
2. Connect an agent: one primary path (Claude Code line with Copy); claude.ai connector, other MCP clients, and `npx speckeel init` folded below.
3. People: humans with their role; owners add someone by GitHub login.
4. Agent tokens: connected agents; owners revoke.
5. Rules: the project's rules; owners add or edit with a form.
6. Learned style: the count, and a link to Insights.

## Landing

Signed out → Sign in. Signed in with no project → Projects (empty state: + New project). Signed in, more than one project and none chosen on this device yet → Projects. Otherwise → Home of the last project.

## Words

Project (not workspace), card (not record) in the UI, Review (the deck), Send back (not reject), Agent token (not identity), People (not access), Project settings (not Settings/Tokens).

## Self-critique (applied)

- *Settings under the avatar?* No: the avatar is about me, settings are about the project. Putting it in the switcher ties it to the project it changes.
- *Projects page as everyone's landing* would add a tap for the common single-project case, so it lands only when there is a real choice to make.
- *Bottom bar plus the card's action bar* would stack two fixed bars; the card hides the tab bar and keeps Back.
- *Five sections in tabs* hide content and add taps on a phone; one page with a jump row is two taps and scannable.
- *Token form for signed-out self-hosters* (no GitHub configured): the sign-in screen shows the token form only then.
