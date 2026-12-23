import { useEffect, useState } from 'react';
import { controlsMark, useControls } from '../../renderer/features/code/controls';
import { orderedProjects } from '../../renderer/features/code/derive';
import { useCodeData } from '../../renderer/features/code/state';
import { codeStrings } from '../../renderer/features/code/strings';
import { composerStrings } from '../../renderer/features/composer/strings';
import { AppMark } from '../../renderer/features/motif/mark/AppMark';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import type { Attachment } from '../../shared/sessions';
import { host } from '../host';
import { open } from '../nav';
import { Box } from '../parts/Box';
import { Mark } from '../parts/bits';
import { Pick } from '../parts/Pick';
import { pocketStrings } from '../strings';
import { ControlChips } from './ControlChips';
import { lastChosen, startThread } from './send';

type Values = Readonly<Record<string, string>>;

/** Something new in one of the projects: which one, with what, and the first message. */
export function New() {
  const s = useStrings(pocketStrings);
  const w = useStrings(composerStrings);
  const c = useStrings(codeStrings);
  const data = useCodeData();
  const [last] = useState(lastChosen);
  const projects = orderedProjects(data.projects).filter((project) => project.exists);
  const ready = data.providers.filter((provider) => provider.state === 'ready');
  const [projectId, setProject] = useState(last.project);
  const [toolId, setTool] = useState(last.tool);
  const [copy, setCopy] = useState<boolean | null>(null);
  const project = projects.find((one) => one.id === projectId) ?? projects[0];
  const provider = ready.find((one) => one.id === toolId) ?? ready[0];

  // What was used last with the tool; the phone changes it for this one thread.
  const [values, setValues] = useState<{ readonly tool: string; readonly of: Values } | null>(null);
  const tool = provider?.id ?? null;
  useEffect(() => {
    if (tool === null) return;
    let live = true;
    host.call('sessions.defaults', { providerId: tool }).then(
      (of) => {
        if (live) setValues((now) => (now?.tool === tool ? now : { tool, of }));
      },
      () => {
        if (live) setValues((now) => (now?.tool === tool ? now : { tool, of: {} }));
      },
    );
    return () => {
      live = false;
    };
  }, [tool]);
  const chosen = values !== null && values.tool === tool ? values.of : null;
  const controls = useControls(chosen === null ? null : tool, chosen ?? {}, controlsMark(provider));

  if (project === undefined || provider === undefined) {
    return (
      <div className="pk-start">
        <AppMark size={32} />
        <h1>{project === undefined ? s.noProjects : c.noTool}</h1>
      </div>
    );
  }
  const canCopy = project.git.isRepository;
  const inCopy = canCopy && (copy ?? project.settings.defaultWorkspace === 'worktree');

  const send = async (text: string, attachments: readonly Attachment[]): Promise<boolean> => {
    const id = await startThread({
      project,
      providerId: provider.id,
      controls: Object.fromEntries(controls.map((control) => [control.id, control.value])),
      text,
      attachments,
      workspace: project.git.detectedAt === 0 ? 'default' : inCopy ? 'worktree' : 'root',
    });
    if (id === null) return false;
    open({ at: 'thread', id });
    return true;
  };

  return (
    <div className="pk-start">
      <AppMark size={32} />
      <h1>{s.whatBuilding}</h1>
      <div className="pk-projects" role="radiogroup" aria-label={s.project}>
        {projects.map((one) => (
          // biome-ignore lint/a11y/useSemanticElements: a capsule that fills when it is the one
          <button
            type="button"
            key={one.id}
            role="radio"
            aria-checked={one.id === project.id}
            onClick={() => {
              setProject(one.id);
              setCopy(null);
            }}
          >
            {one.name}
          </button>
        ))}
      </div>
      <Box
        draftKey="new"
        hint={s.askAnything}
        wide
        pictures={provider.capabilities.includes('images')}
        onSend={send}
        chips={
          <>
            {ready.length > 1 && (
              <Pick
                label={s.tool}
                icon={<Mark tool={provider.id} size={14} />}
                now={provider.name}
                value={provider.id}
                options={ready.map((one) => ({
                  id: one.id,
                  label: one.name,
                  icon: <Mark tool={one.id} size={20} />,
                }))}
                onPick={setTool}
              />
            )}
            <ControlChips
              tool={ready.length > 1 ? null : provider.id}
              controls={controls}
              onPick={(controlId, value) =>
                setValues({ tool: provider.id, of: { ...chosen, [controlId]: value } })
              }
            />
            {canCopy && (
              <Pick
                label={s.where}
                icon={<Icon name={inCopy ? 'git-fork' : 'folder'} size={14} />}
                now={inCopy ? w.workspaceWorktree : w.workspaceRoot}
                value={inCopy ? 'worktree' : 'root'}
                options={[
                  { id: 'worktree', label: w.workspaceWorktree },
                  { id: 'root', label: w.workspaceRoot },
                ]}
                onPick={(id) => setCopy(id === 'worktree')}
              />
            )}
          </>
        }
      />
    </div>
  );
}
