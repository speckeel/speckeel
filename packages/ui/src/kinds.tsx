// One visual language for record kinds: a drawn icon, a hue, a plain name and a one-line metaphor.
// Every screen that names a kind goes through here, so a TERM always looks like a TERM.
import { PageHead } from './shared.tsx';

type KindInfo = { name: string; plural: string; says: string; example: string; hue: number; icon: React.ReactNode };

export const KIND: Record<string, KindInfo> = {
  TERM: {
    name: 'Word', plural: 'Words', says: 'A word we agree on', hue: 212,
    example: '"Run" means one execution of a workflow, never "job".',
    icon: <><path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z" /><path d="M5 20.5A2.5 2.5 0 0 1 7.5 18H19v3H7.5" /><path d="M9 7.5h6M9 11h4" /></>,
  },
  MOD: {
    name: 'Part', plural: 'Parts', says: 'A part of the app and what it owns', hue: 28,
    example: 'The billing part owns invoices and talks to the payment provider.',
    icon: <><rect x="4" y="7" width="16" height="13" rx="2" /><path d="M9 7V4.5h6V7M4 12.5h16M11 12.5v2h2v-2" /></>,
  },
  INV: {
    name: 'Promise', plural: 'Promises', says: 'Something that is always true', hue: 166,
    example: 'A run ends exactly once.',
    icon: <><path d="M12 3l7.5 3v5.5c0 4.6-3.1 7.8-7.5 9.5-4.4-1.7-7.5-4.9-7.5-9.5V6z" /><path d="M8.8 12.2l2.2 2.2 4.3-4.6" /></>,
  },
  SM: {
    name: 'Life cycle', plural: 'Life cycles', says: 'The stages a thing goes through', hue: 262,
    example: 'An order goes from placed to paid to shipped.',
    icon: <><circle cx="6" cy="6.5" r="2.5" /><circle cx="18" cy="6.5" r="2.5" /><circle cx="12" cy="18" r="2.5" /><path d="M8.5 6.5h7M16.9 8.8l-3.7 7M7.1 8.8l3.7 7" /></>,
  },
  SC: {
    name: 'Story', plural: 'Stories', says: 'What happens when someone does something', hue: 330,
    example: 'Given a failed run, when you press Retry, then it starts again.',
    icon: <><path d="M4 10h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" /><path d="M4 10l-.6-3.4L18.8 4l.6 3.4" /><path d="M8.2 5.9l2.4 3.3M13.3 5l2.4 3.4" /></>,
  },
  FLOW: {
    name: 'Journey', plural: 'Journeys', says: 'A path through several steps', hue: 190,
    example: 'Sign up, confirm email, pick a plan, land on the dashboard.',
    icon: <><circle cx="5.5" cy="18.5" r="2" /><circle cx="18.5" cy="5.5" r="2" /><path d="M7.5 18.5h6a3 3 0 0 0 0-6h-3a3 3 0 0 1 0-6h6" /></>,
  },
  ENTITY: {
    name: 'Entity', plural: 'Entities', says: 'A kind of thing the app stores', hue: 150,
    example: 'An Invite has an email, a role and a date it expires, and belongs to one Project.',
    icon: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 9h16M8 13h8M8 16.5h5" /></>,
  },
  CONFLICT: {
    name: 'Conflict', plural: 'Conflicts', says: 'Two approved cards that disagree', hue: 352,
    example: 'A promise says an invite lasts 7 days; a story lets one in on day 10.',
    icon: <><path d="M4 6h7v5H4zM13 13h7v5h-7z" /><path d="M11 8.5l2 2M15.5 6.5l-2 4 3 1-2 4" /></>,
  },
  DEC: {
    name: 'Choice', plural: 'Choices', says: 'A choice only you can make', hue: 44,
    example: 'Retry failed runs automatically, or ask a person first?',
    icon: <><path d="M12 3v18M9 21h6" /><path d="M5.5 5H17l2.5 2.5L17 10H5.5zM18.5 12.5H7L4.5 15 7 17.5h11.5z" /></>,
  },
  GAP: {
    name: 'Gap', plural: 'Gaps', says: 'Something missing or broken', hue: 4,
    example: 'Nothing stops a run that waits forever.',
    icon: <><ellipse cx="12" cy="17.5" rx="8.5" ry="3" /><path d="M12 3.5v7.5M8.8 8l3.2 3.2L15.2 8" /></>,
  },
  REQ: {
    name: 'Target', plural: 'Targets', says: 'How fast or how much', hue: 96,
    example: 'A page loads in under two seconds.',
    icon: <><path d="M3.8 17.5a8.2 8.2 0 1 1 16.4 0" /><path d="M12 17.5l4.2-5.2" /><circle cx="12" cy="17.5" r="1.4" /><path d="M6.5 11.5l1 .8M12 7.2v1.3M17.5 11.5l-1 .8" /></>,
  },
  RULE: {
    name: 'Rule', plural: 'Rules', says: 'A rule agents must follow', hue: 232,
    example: 'Changing a promise always tells the owner.',
    icon: <><path d="M12 4v16M8 20h8M5 7.5h14" /><path d="M5 7.5L2.5 13a2.6 2.6 0 0 0 5 0zM19 7.5L16.5 13a2.6 2.6 0 0 0 5 0z" /></>,
  },
  SKILL: {
    name: 'Skill', plural: 'Skills', says: 'How agents should work', hue: 286,
    example: 'Before writing code, read the approved cards for the task.',
    icon: <><path d="M8 3.5h10.5a2 2 0 0 1 2 2V7H16.5" /><path d="M16.5 5.5v12.5a2.5 2.5 0 0 1-5 0V17H3.5v1a2.5 2.5 0 0 0 2.5 2.5h8M8 3.5a2 2 0 0 0-2 2V17M9.5 8.5h4M9.5 12h4" /></>,
  },
  CR: {
    name: 'Edit', plural: 'Edits', says: 'A proposed change to something approved', hue: 18,
    example: 'Change "run" so it also covers paused runs.',
    icon: <><path d="M4 20l1.1-4.4L15.8 4.9a2 2 0 0 1 2.8 0l.5.5a2 2 0 0 1 0 2.8L8.4 18.9z" /><path d="M14 6.8l3.2 3.2M13 20h7" /></>,
  },
  WORK: {
    name: 'Task', plural: 'Tasks', says: 'A piece of work for an agent', hue: 70,
    example: 'Add a timeout to waiting runs.',
    icon: <><path d="M13.5 3.5l7 7-2.3 2.3-7-7z" /><path d="M12.4 8.3L4 16.7a1.6 1.6 0 0 0 0 2.3l1 1a1.6 1.6 0 0 0 2.3 0l8.4-8.4" /></>,
  },
};

export const kindOf = (k: string): KindInfo =>
  KIND[k] ?? { name: k, plural: k, says: '', example: '', hue: 210, icon: <circle cx="12" cy="12" r="7" /> };

export const hueStyle = (k: string) => ({ '--h': kindOf(k).hue } as React.CSSProperties);

/** The icon alone, on its tinted tile. Decorative: callers put the name next to it. */
export function KindIcon({ kind, size = 'm' }: { kind: string; size?: 's' | 'm' | 'l' }) {
  return (
    <span className={`kicon ${size}`} style={hueStyle(kind)} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{kindOf(kind).icon}</svg>
    </span>
  );
}

/** Icon plus plain name: how a kind is shown everywhere. */
export const KindTag = ({ kind, id }: { kind: string; id?: string }) => (
  <span className="ktag"><KindIcon kind={kind} size="s" />{kindOf(kind).name}{id && <span className="rid">{id}</span>}</span>
);

/** The legend: what each kind of card means, with an example. */
export function Legend() {
  return (
    <>
      <PageHead back={['#/map', 'Map']} title="What the cards mean" lede="Agents write everything they learn about your app as cards. Each kind of card has its own picture." />
      <ul className="legend">
        {Object.entries(KIND).map(([k, v]) => (
          <li key={k}>
            <KindIcon kind={k} size="l" />
            <span><b>{v.name}</b> <span className="rid">{k}</span><br />{v.says}.<q>{v.example}</q></span>
          </li>
        ))}
      </ul>
      <p className="note">Browse a kind to see all its cards. <a href="#/tour">Replay the tour</a></p>
    </>
  );
}
