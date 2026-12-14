import { active, chosen, saved, session } from './api.ts';
import { ProjectTile, Waiting, canSettle, openProject } from './nav.tsx';
import { PageHead } from './shared.tsx';
import { Calm } from './tour.tsx';

/** Every project you are in, one card each. The landing page when there is a choice to make (none yet, or several). */
export function Projects() {
  const me = active();
  const all = saved();
  const add = <a className="button small" href="#/new">+ New project</a>;
  return (
    <>
      <PageHead back={me && chosen() ? ['#/', 'Home'] : undefined} title="Your projects" action={all.length ? add : undefined}
        lede={all.length ? 'One project per repository. Pick one to open it.' : undefined} />
      {!all.length && (
        <div className="empty-state">
          <Calm />
          <p className="lede">{session.login ? 'No projects yet. Connect a GitHub repository and your agents can start drafting.' : 'Sign in to see your projects.'}</p>
          <a className="button" href="#/new">+ New project</a>
        </div>
      )}
      <ul className="pcards">
        {all.map((s) => (
          <li key={s.token}>
            <button className="pcard" onClick={() => openProject(s)} aria-current={s.token === me?.token || undefined}>
              <ProjectTile name={s.project.name} />
              <span className="pname"><b>{s.project.name}</b><small>{s.project.repo ?? 'No repository linked'}</small><small className="role">{s.role}{s.token === me?.token && ', open now'}</small></span>
              {canSettle(s) && (s.pending ? <Waiting n={s.pending} label /> : <span className="note">All reviewed</span>)}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
