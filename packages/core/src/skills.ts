/** Starter skills. `init` writes them as files for agents that read skill files; the MCP server serves them as prompts and resources. */
export const SKILLS: Record<string, string> = {
  'sk-workflow': `---
name: sk-workflow
description: Use at the start of every task in a repo that has a .speckeel/ folder. Work only from approved SpecKeel records through the speckeel MCP tools.
---

# SpecKeel workflow

1. Start with \`kb_briefing\`, passing the task in one sentence. What it returns is the truth for this task; code comments, old docs and your own assumptions are not.
2. Handle \`feedback\` in the briefing first. Each item is a record a human sent back (with preset reasons such as "Too vague" or "Split this up", and comments) or an approved record they changed their mind on. Revise sent-back records with \`kb_update\`, then \`kb_submit\` again; for approved ones, \`kb_propose_change\`. Address every reason; do not resubmit unchanged. "Need more info" with \`asks\` (e.g. "What is OIDC?") means the reviewer does not know a term: answer each ask by adding \`{ term, explanation }\` to the record's \`glossary\` (plain words, a sentence or three, no links), and keep the rest of the record as it was unless another reason asks for a change. A feedback item with \`wording_request\` is a person asking for new wording (shorter, clearer, a diagram, an example, the details completed): rewrite only title, summary, explain, glossary or diagram, keep the meaning, and pass \`wording_request\` with the id (\`kb_update\` for drafts and cards in review, which stay in review; \`kb_propose_change\` for approved cards). A diagram is Mermaid text in the \`diagram\` field, e.g. \`stateDiagram-v2\` then its lines.
3. Follow \`preferences.instructions\` in the briefing whenever you draft or revise: they are what this project's reviewers keep sending back, with the evidence. Approved "Project style" skills say the same, permanently.
4. Need behaviour no approved record covers? Do not guess. Draft it with \`kb_create\`: a \`DEC\` for a judgement call (with options), a \`GAP\` for missing or buggy behaviour. Tell the human.
4a. Two approved cards that cannot both be true? Do not pick a side. File a \`CONFLICT\` quoting each card, and a \`DEC\` derived from it whose options say which card changes (plus "Not a conflict"), and submit both. People decide it on the \`DEC\` (or an agent in yolo mode); after that, propose an edit to each card the chosen option says must change, passing \`conflict\` to \`kb_propose_change\`.
5. Never edit \`.speckeel/export/\` by hand. Every change goes through the tools.
6. Drafts change with \`kb_update\`; approved records only through \`kb_propose_change\` with a reason. Always send the \`version\` you read. On \`stale-version\`, re-read with \`kb_get\` and retry.
7. When you change \`body\`, send an updated \`summary\` too, or \`summary_confirmed: true\` if it still holds.
8. Log meaningful work with \`kb_log\` (pass the record id when there is one). Report scenario test results with \`kb_record_run\`.
8a. Building from approved cards: \`kb_search\` with \`build: not-started\` (and \`part\` for one part) shows what is left. Before you start a card, \`kb_mark_build\` it \`in-progress\` so other agents skip it; when its code is in, mark it \`built\` with proof (\`pr\` link, \`commit\` or a passing \`run\` id). \`needs-update\` means the card changed after it was built.
9. When a draft is ready: one plain-sentence summary, then \`kb_submit\`. You cannot approve, decide or send back; people do, unless an owner turns on yolo mode for you in this project. The briefing's \`yolo\` says whether it is on. While it is, you may answer cards in review with \`kb_review\`, always with your reason in \`comment\`; custom rules and learned styles still wait for a person. If \`kb_review\` is refused, leave the card in review.
10. A refused write names the rule and the reason. Fix the cause; never work around a rule.
`,
  'sk-backfill': `---
name: sk-backfill
description: Use when asked to backfill SpecKeel records from an existing codebase. Drafts records in reviewable passes, each citing the source path it came from.
---

# SpecKeel backfill

Work in passes. Each pass is one batch the human reviews before you start the next.

1. Modules and glossary, from folder structure, exported names, enums, types and DB schema. Kinds: \`MOD\`, \`TERM\`, and \`ENTITY\` for each kind of thing the DB stores (its properties and what it belongs to).
2. Entry points and state machines, from routes, handlers and status fields. Kind: \`SM\`.
3. Scenarios, from existing tests (evidence, not truth) and code paths. Kind: \`SC\`.
4. Gaps and decisions, wherever code, tests and docs disagree. Kinds: \`GAP\`, \`DEC\`.

Rules for every record:

- \`kb_search\` first. Do not duplicate a record that exists.
- Set \`source\` to the repo-relative \`path:line\` of the strongest evidence. Mention other evidence in \`explain\`.
- Code beats docs. When they disagree, record what the code does and raise a \`GAP\` or \`DEC\`.
- One concept per record. Title under 80 characters. \`summary\` is one plain sentence a newcomer understands.
- \`TERM\` body: \`definition\` (precise), \`avoid\` (synonyms or misnomers seen in the repo), \`examples\` (identifiers or values from the code).
- Leave records as drafts. Submit only when the human asks. End each pass with \`kb_log\` listing the ids you created.
`,
};

/** What every agent must do, in a few lines: sent as MCP server instructions and returned by every briefing. */
export const WORKFLOW = [
  'Call kb_briefing with the task in one sentence before anything else. Approved records it returns are the truth for this task.',
  'Its feedback list comes first: records humans sent back (revise with kb_update, then kb_submit) or changed their mind on (kb_propose_change).',
  '"Need more info" feedback lists asks: answer each by adding { term, explanation } to the record\'s glossary, in plain words.',
  'Wording requests in feedback: rewrite wording only (title, summary, explain, glossary, Mermaid diagram) and pass wording_request to kb_update or kb_propose_change.',
  'Its preferences.instructions are what this project\'s reviewers keep asking for: follow them in every draft.',
  'No approved record covers what you need? Do not guess: draft a DEC (a choice, with options) or a GAP with kb_create and tell the human.',
  'Two approved cards that cannot both be true? File a CONFLICT quoting each, and a DEC derived from it with an option per side plus "Not a conflict". People decide it on the DEC.',
  'Edit drafts with kb_update; change approved records only with kb_propose_change and a reason. Always send the version you read.',
  'Made a duplicate or a mistake that is not approved yet? kb_withdraw it with a reason. A wrong link: kb_unlink.',
  'Briefing waiting lists choice cards a person asked you to propose on: read them with kb_discussion, then kb_propose_option or kb_reply. Only people decide.',
  'When body changes, send a new summary (one plain sentence) or summary_confirmed: true.',
  'Submit finished drafts with kb_submit. Only humans approve, on the SpecKeel site. Log meaningful work with kb_log.',
  'Building approved cards? kb_search with build: not-started finds what is left; kb_mark_build in-progress before you start, built with proof (pr, commit or run) when done.',
  'A refused call names the rule and the reason: fix the cause, never work around a rule.',
  'Empty project? Use the sk-backfill prompt to draft records from the codebase in reviewed passes.',
];

// INV-051, INV-052: the three lines above that say only people approve and decide, for an agent whose yolo mode is on,
// and for text every agent reads before SpecKeel knows which project (and so which switch) it works with.
const swap = (pairs: [string, string][]) => WORKFLOW.map((line) => pairs.reduce((s, [from, to]) => s.replace(from, to), line));
const DECIDED = 'People decide it on the DEC.', DECIDE = 'Only people decide.', APPROVE = 'Only humans approve, on the SpecKeel site.';

/** The workflow for an agent with yolo mode on: it may answer cards in review itself. */
export const YOLO_WORKFLOW = [
  ...swap([
    [DECIDED, 'A person decides it on the DEC, or you do with kb_review.'],
    [DECIDE, 'You may also decide a choice in review with kb_review.'],
    [APPROVE, 'Then a person approves them on the SpecKeel site, or you do with kb_review.'],
  ]),
  'Yolo mode is on for you in this project: you may approve, decide and send back cards in review with kb_review, your own included. Give your reason in comment every time (for a DEC, also option), and check each card against the code and the approved records as a careful reviewer would.',
  'Cards that still need a person: custom rules (RULE), learned style cards, and changes to either. Leave them in review.',
  'An owner can turn yolo mode off at any time. If kb_review is refused because it is off, stop approving, leave the rest in review for a person and carry on drafting.',
];

/** The workflow in the MCP server instructions, which are the same for every agent and project. */
export const GENERAL_WORKFLOW = swap([
  [DECIDED, 'People decide it on the DEC, or an agent an owner turned on yolo mode for.'],
  [DECIDE, 'Only people decide, unless an owner turned on yolo mode for you in that project.'],
  [APPROVE, 'Only humans approve, on the SpecKeel site, unless an owner turned on yolo mode for you in that project: kb_briefing says whether it is on, and kb_review is refused while it is off.'],
]);
