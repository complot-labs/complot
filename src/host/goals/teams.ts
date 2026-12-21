import type { AgentColor, AgentDraft, ConnectedApp } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { ReadyTeam, TeamId } from '../../shared/goals';
import type { Project } from '../../shared/projects';
import type { ProviderId } from '../../shared/sessions';
import type { teamStrings } from './strings';

/**
 * Teams that are ready to start with one press. A team is offered only when what it works with is
 * here: a project under git, a repository on a connected code host, an app the person signed in
 * to.
 */

type Words = (typeof teamStrings)['en'];

export interface TeamFacts {
  readonly projects: readonly Project[];
  /** The code host answers for this person. */
  readonly hosted: boolean;
  readonly apps: readonly ConnectedApp[];
}

const CALENDARS = /calendar|calendly|^cal$|^fastmail$/;

function serviceOf(app: ConnectedApp): string {
  const { service } = app.transport as { readonly service?: unknown };
  return typeof service === 'string' ? service : '';
}

/** Signed in, or needing no sign-in at all. */
const works = (app: ConnectedApp): boolean =>
  app.signIn == null || app.signIn.state === 'connected';

const mailApps = (apps: readonly ConnectedApp[]): ConnectedApp[] =>
  apps.filter((app) => works(app) && catalogApp(serviceOf(app))?.watchable === true);
const calendarApps = (apps: readonly ConnectedApp[]): ConnectedApp[] =>
  apps.filter((app) => works(app) && CALENDARS.test(serviceOf(app)));

const lastUsed = (a: Project, b: Project): number =>
  (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt);

const underGit = (projects: readonly Project[]): Project[] =>
  projects.filter((project) => project.exists && project.git.isRepository).sort(lastUsed);

const onHost = (facts: TeamFacts): Project[] =>
  facts.hosted ? underGit(facts.projects).filter((project) => project.git.repo !== null) : [];

interface Member {
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
  readonly faceSeed: string;
  readonly color: AgentColor;
  /** Apps switched on for it. */
  readonly apps: readonly string[];
}

const names = (apps: readonly ConnectedApp[]): string => apps.map((app) => app.name).join(', ');

/** Who a team is made of on this project, with these apps. */
function membersOf(id: TeamId, w: Words, project: Project | null, facts: TeamFacts): Member[] {
  const member = (
    name: string,
    role: string,
    instructions: string,
    faceSeed: string,
    color: AgentColor,
    apps: readonly string[] = [],
  ): Member => ({ name, role, instructions, faceSeed, color, apps });
  const place = project?.name ?? '';
  const repo = project?.git.repo ?? null;
  const hosted = repo === null ? place : `${repo.owner}/${repo.name}`;
  switch (id) {
    case 'ship':
      return [
        member(w.reviewer, w.reviewerRole, w.reviewerDo(place), 'tile:3', 'violet'),
        member(w.tester, w.testerRole, w.testerDo(place), 'fin:2', 'teal'),
      ];
    case 'research':
      return [
        member(w.researcher, w.researcherRole, w.researcherDo, 'kite:4', 'blue'),
        member(w.writer, w.writerRole, w.writerDo, 'cloud:2', 'green'),
        member(w.checker, w.checkerRole, w.checkerDo, 'pill:5', 'pink'),
      ];
    case 'repository':
      return [
        member(w.triage, w.triageRole, w.triageDo(hosted), 'drop:3', 'orange'),
        member(w.updates, w.updatesRole, w.updatesDo(hosted), 'comb:2', 'green'),
        member(w.releases, w.releasesRole, w.releasesDo(hosted), 'arch:4', 'indigo'),
      ];
    case 'inbox': {
      const mail = mailApps(facts.apps);
      const calendar = calendarApps(facts.apps);
      const ids = (apps: readonly ConnectedApp[]) => apps.map((app) => app.id);
      return [
        ...(mail.length === 0
          ? []
          : [member(w.mail, w.mailRole, w.mailDo(names(mail)), 'bean:3', 'blue', ids(mail))]),
        ...(calendar.length === 0
          ? []
          : [
              member(
                w.calendar,
                w.calendarRole,
                w.calendarDo(names(calendar)),
                'clover:2',
                'red',
                ids(calendar),
              ),
            ]),
      ];
    }
  }
}

function projectsFor(id: TeamId, facts: TeamFacts): Project[] {
  if (id === 'ship') return underGit(facts.projects);
  if (id === 'repository') return onHost(facts);
  return [];
}

const needsProject = (id: TeamId): boolean => id === 'ship' || id === 'repository';

/** The teams that apply here, each with who is in it. */
export function readyTeams(facts: TeamFacts, w: Words): ReadyTeam[] {
  const teams: ReadyTeam[] = [];
  for (const id of ['ship', 'research', 'repository', 'inbox'] as const) {
    const projects = projectsFor(id, facts);
    if (needsProject(id) && projects.length === 0) continue;
    const members = membersOf(id, w, projects[0] ?? null, facts);
    if (members.length === 0) continue;
    teams.push({
      id,
      title: w[id],
      projects: projects.map((project) => ({ id: project.id, name: project.name })),
      members: [
        ...(id === 'ship'
          ? [
              {
                kind: 'code' as const,
                name: w.code,
                role: w.codeRole,
                faceSeed: '',
                color: 'slate' as const,
              },
            ]
          : []),
        ...members.map(({ name, role, faceSeed, color }) => ({
          kind: 'agent' as const,
          name,
          role,
          faceSeed,
          color,
        })),
      ],
    });
  }
  return teams;
}

/** The agents a team is made of, ready to create, each with the apps it is given. */
export function draftsOf(
  id: TeamId,
  facts: TeamFacts,
  w: Words,
  on: {
    readonly projectId: string | null;
    readonly providerId: ProviderId;
    readonly controls: Readonly<Record<string, string>>;
  },
): readonly { readonly draft: AgentDraft; readonly apps: readonly string[] }[] {
  const projects = projectsFor(id, facts);
  const project = projects.find((entry) => entry.id === on.projectId) ?? projects[0] ?? null;
  if (needsProject(id) && project === null) return [];
  return membersOf(id, w, project, facts).map((member) => ({
    apps: member.apps,
    draft: {
      name: member.name,
      role: member.role,
      color: member.color,
      faceSeed: member.faceSeed,
      instructions: member.instructions,
      providerId: on.providerId,
      controls: on.controls,
      browserMode: null,
      tools: null,
      folders: project === null ? [] : [{ path: project.path, projectId: project.id }],
    },
  }));
}
