/**
 * What an agent may do in Code, in its details: whether it starts threads at all, the tool and
 * model they run on, and the projects it no longer asks for. Its threads never get more access
 * than the agent itself has, whatever is chosen here, so nothing says so with a warning.
 */
import { useEffect } from 'react';
import type { Agent } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Chip } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuItem } from '../../../ui/Menu';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { Switch } from '../../../ui/Switch';
import { fail } from '../actions';
import { loadControls, useControls } from '../controls';
import { useAgents } from '../store';
import { ToolControls } from '../ToolControls';
import { useCodeProjects } from './OwnerItems';
import { readAccess, useAccess } from './store';
import { goalStrings } from './strings';

export function CodeAccessSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(goalStrings);
  const access = useAccess(agent.id);
  const projects = useCodeProjects();
  const { providers } = useAgents();
  useEffect(() => readAccess(agent.id), [agent.id]);
  const chosen = access?.tool ?? null;
  const provider =
    providers.find((entry) => entry.id === (chosen?.providerId ?? agent.providerId)) ?? null;
  const reading = useControls(
    chosen === null ? null : (provider?.id ?? null),
    chosen?.controls ?? {},
    provider?.state === 'ready',
  );
  // Without a project under git there is nowhere to start a thread: nothing to choose.
  if (access === null || projects.length === 0) return null;
  const others = projects.filter(
    (project) => !access.projects.some((entry) => entry.projectId === project.id),
  );
  const set = (change: {
    on?: boolean;
    project?: { projectId: string; allowed: boolean };
    tool?: { providerId: string; controls: Record<string, string> } | null;
  }) =>
    host.call('goals.setCodeAccess', { agentId: agent.id, ...change }).then(() => undefined, fail);
  const choose = async (providerId: string, modelId?: string): Promise<void> => {
    const controls = await loadControls(providerId).catch(() => []);
    const model = controls.find((control) => control.role === 'model');
    await set({
      tool: {
        providerId,
        controls: model === undefined || modelId === undefined ? {} : { [model.id]: modelId },
      },
    });
  };
  return (
    <SettingsCard label={s.codeSection}>
      <SettingsRow label={s.codeOn}>
        <Switch
          checked={access.on}
          label={s.codeOn}
          data-control="code-on"
          onCheckedChange={(on) => void set({ on })}
        />
      </SettingsRow>
      {access.on && provider !== null && (
        <SettingsRow label={s.codeRunsOn}>
          {chosen === null || reading.controls === null ? (
            <Button
              size={28}
              iconEnd="chevron-down"
              data-control="code-tool"
              onClick={() => choose(provider.id)}
            >
              {s.codeAsYours}
            </Button>
          ) : (
            <ToolControls
              scopeKey={`code:${agent.id}`}
              providers={providers}
              provider={provider}
              controls={reading.controls}
              busy={false}
              started={false}
              text="ui"
              onControlChange={(id, value) =>
                void set({
                  tool: {
                    providerId: provider.id,
                    controls: { ...chosen.controls, [id]: value },
                  },
                })
              }
              onHandOff={(pick) => void choose(pick.providerId, pick.modelId)}
            />
          )}
        </SettingsRow>
      )}
      {access.on && (
        <SettingsRow
          label={s.codeProjects}
          {...(access.projects.length === 0 ? { helper: s.codeNoProjects } : {})}
        >
          <span className="gl-projects">
            {access.projects.map((project) => (
              <Chip
                key={project.projectId}
                icon="git-branch"
                onRemove={() =>
                  void set({ project: { projectId: project.projectId, allowed: false } })
                }
              >
                {project.name}
              </Chip>
            ))}
            {others.length > 0 && (
              <Menu
                align="end"
                filter={others.length > 10}
                trigger={
                  <IconButton
                    size={24}
                    icon="plus"
                    label={s.codeAddProject}
                    data-control="code-add-project"
                  />
                }
              >
                {others.map((project) => (
                  <MenuItem
                    key={project.id}
                    icon="git-branch"
                    onSelect={() => void set({ project: { projectId: project.id, allowed: true } })}
                  >
                    {project.name}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </span>
        </SettingsRow>
      )}
    </SettingsCard>
  );
}
