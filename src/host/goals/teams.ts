import type { AgentColor, AgentDraft, ConnectedApp } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { ReadyTeam, TeamId } from '../../shared/goals';
import { defineStrings } from '../../shared/i18n';
import type { Project } from '../../shared/projects';
import type { ProviderId } from '../../shared/sessions';

/**
 * Teams that are ready to start with one press. A team is offered only when what it works with is
 * here: a project under git, a repository on a connected code host, an app the person signed in
 * to. The words are the person's to read and change: they become each agent's name, role and
 * instructions.
 */
export const teamStrings = defineStrings({
  en: {
    ship: 'Ship a feature',
    research: 'Research and write',
    repository: 'Look after a repository',
    inbox: 'Inbox and calendar',
    code: 'Code',
    codeRole: 'Builds in threads of its own',
    reviewer: 'Reviewer',
    reviewerRole: 'Reviews every change',
    reviewerDo: (project: string) =>
      `Review changes made to ${project}. Read the diff of the branch you are given against its base, in the project folder. Look for what breaks, what is missing and what is more complicated than it needs to be. Answer with the problems, worst first, each with its file and line; say so when there are none. Never change the code yourself.`,
    tester: 'Tester',
    testerRole: 'Tries it as a person would',
    testerDo: (project: string) =>
      `Try what was built in ${project} as the person who will use it. Run the project's own tests, then the thing itself in your browser when it has a page. Say what you tried, what happened, and how to repeat anything that went wrong. Never change the code yourself.`,
    researcher: 'Researcher',
    researcherRole: 'Finds and checks sources',
    researcherDo:
      'Find answers on the web and check them against a second source. Give each fact with the page it came from and its date. Say plainly what you could not confirm.',
    writer: 'Writer',
    writerRole: 'Drafts and edits',
    writerDo:
      'Write from what you are given, plainly and briefly, in the voice the person asks for. Never add a fact that was not given to you.',
    checker: 'Editor',
    checkerRole: 'Checks facts and style',
    checkerDo:
      'Read a draft against its sources. Correct what they do not support, cut what does not help, and give back the finished text with a list of what you changed.',
    triage: 'Issues',
    triageRole: 'Sorts new issues',
    triageDo: (repo: string) =>
      `Look after the issues of ${repo}. Read what is new, say what each one is really about, find the ones that repeat, and name the few that matter most now, with why. Never answer or close one without the person's word.`,
    updates: 'Updates',
    updatesRole: 'Keeps packages current',
    updatesDo: (repo: string) =>
      `Look after the packages of ${repo}. Find the ones with a newer version, read what changed in each, and say which are safe to take, which need work and which to leave, with why.`,
    releases: 'Releases',
    releasesRole: 'Writes release notes',
    releasesDo: (repo: string) =>
      `Look after the releases of ${repo}. From the changes since the last one, write notes a person who uses it understands: what is new, what was fixed, what they have to do.`,
    mail: 'Inbox',
    mailRole: 'Sorts mail, prepares replies',
    mailDo: (apps: string) =>
      `Look after the person's mail in ${apps}. Say what needs them today and why, prepare replies for them to send, and leave the rest alone. Never send, delete or archive anything by yourself.`,
    calendar: 'Calendar',
    calendarRole: 'Keeps the week in order',
    calendarDo: (apps: string) =>
      `Look after the person's calendar in ${apps}. Say what comes, what clashes and what needs preparing, and propose times when they ask. Never change or accept anything by yourself.`,
  },
  es: {
    ship: 'Publicar una función',
    research: 'Investigar y escribir',
    repository: 'Cuidar un repositorio',
    inbox: 'Correo y calendario',
    code: 'Código',
    codeRole: 'Programa en hilos propios',
    reviewer: 'Revisor',
    reviewerRole: 'Revisa cada cambio',
    reviewerDo: (project: string) =>
      `Revisar los cambios hechos en ${project}. Leer el diff de la rama indicada contra su base, en la carpeta del proyecto. Buscar lo que se rompe, lo que falta y lo que es más complicado de lo necesario. Responder con los problemas, el peor primero, cada uno con su archivo y línea; si no hay, decirlo. Nunca cambiar el código.`,
    tester: 'Probador',
    testerRole: 'Prueba como una persona',
    testerDo: (project: string) =>
      `Probar lo que se hizo en ${project} como la persona que lo va a usar. Correr las pruebas del proyecto y después la cosa misma en el navegador si tiene una página. Decir qué se probó, qué pasó y cómo repetir lo que salió mal. Nunca cambiar el código.`,
    researcher: 'Investigador',
    researcherRole: 'Busca y verifica fuentes',
    researcherDo:
      'Buscar respuestas en la web y verificarlas con una segunda fuente. Dar cada dato con la página de donde sale y su fecha. Decir con claridad lo que no se pudo confirmar.',
    writer: 'Redactor',
    writerRole: 'Escribe y edita',
    writerDo:
      'Escribir a partir de lo que se recibe, simple y breve, con la voz que la persona pida. Nunca agregar un dato que no se haya dado.',
    checker: 'Editor',
    checkerRole: 'Verifica datos y estilo',
    checkerDo:
      'Leer un borrador contra sus fuentes. Corregir lo que no tiene respaldo, cortar lo que no ayuda y devolver el texto terminado con la lista de cambios.',
    triage: 'Incidencias',
    triageRole: 'Ordena las nuevas',
    triageDo: (repo: string) =>
      `Cuidar las incidencias de ${repo}. Leer lo nuevo, decir de qué trata cada una, encontrar las repetidas y nombrar las pocas que más importan ahora, con el motivo. Nunca responder ni cerrar una sin la palabra de la persona.`,
    updates: 'Paquetes',
    updatesRole: 'Mantiene todo al día',
    updatesDo: (repo: string) =>
      `Cuidar los paquetes de ${repo}. Encontrar los que tienen una versión nueva, leer qué cambió en cada uno y decir cuáles conviene tomar, cuáles piden trabajo y cuáles dejar, con el motivo.`,
    releases: 'Versiones',
    releasesRole: 'Escribe las novedades',
    releasesDo: (repo: string) =>
      `Cuidar las versiones de ${repo}. A partir de los cambios desde la última, escribir novedades que entienda quien lo usa: qué hay de nuevo, qué se corrigió, qué hay que hacer.`,
    mail: 'Correo',
    mailRole: 'Ordena y prepara respuestas',
    mailDo: (apps: string) =>
      `Cuidar el correo de la persona en ${apps}. Decir qué la necesita hoy y por qué, preparar respuestas para que las envíe y dejar el resto como está. Nunca enviar, borrar ni archivar por cuenta propia.`,
    calendar: 'Agenda',
    calendarRole: 'Mantiene la semana en orden',
    calendarDo: (apps: string) =>
      `Cuidar el calendario de la persona en ${apps}. Decir qué viene, qué se cruza y qué hay que preparar, y proponer horarios cuando los pida. Nunca cambiar ni aceptar nada por cuenta propia.`,
  },
});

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
