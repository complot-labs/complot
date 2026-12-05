/**
 * Projects: the folders the person added. Removing a project never deletes
 * files. Optional values are `null`; times are epoch milliseconds.
 */

import type { GitRemote } from './git';
import type { RepoRef } from './hosting';

export type ProjectErrorCode =
  /** The path does not exist or is not a folder. */
  | 'projects.invalid_folder'
  | 'projects.not_found'
  /** The folder is already a project. `data: { id }`. */
  | 'projects.exists';

export interface ProjectGit {
  readonly isRepository: boolean;
  readonly root: string | null;
  /** The folder sits inside a bigger repository. */
  readonly isSubfolder: boolean;
  readonly defaultBranch: string | null;
  readonly remotes: readonly GitRemote[];
  /** The hosted repository of the primary remote (GitHub when a remote points there). */
  readonly repo: RepoRef | null;
  readonly detectedAt: number;
}

export interface RunScript {
  readonly name: string;
  readonly command: string;
}

export interface ProjectSettings {
  /** Where new threads run: their own worktree, or the project folder itself. */
  readonly defaultWorkspace: 'worktree' | 'root';
  /** Base branch for new worktrees; `null`: the remote default branch. */
  readonly baseBranch: string | null;
  /** Runs in every new worktree (in a shell, from the worktree folder). */
  readonly setupScript: string | null;
  /** Untracked files to copy into a new worktree: patterns like `.env*` or `config/*.local.json`. */
  readonly copyFiles: readonly string[];
  /** The person's run scripts; `null` until edited (then `detectedScripts` is used). */
  readonly runScripts: readonly RunScript[] | null;
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly pinned: boolean;
  readonly order: number;
  readonly createdAt: number;
  readonly lastOpenedAt: number | null;
  /** `false` when the folder is gone (moved or deleted outside the app). */
  readonly exists: boolean;
  readonly git: ProjectGit;
  readonly settings: ProjectSettings;
  /** Scripts found in the folder's `package.json`, as commands for its package manager. */
  readonly detectedScripts: readonly RunScript[];
}

export interface ProjectsDomain {
  methods: {
    list: { params: undefined; result: readonly Project[] };
    get: { params: { readonly id: string }; result: Project };
    add: { params: { readonly path: string; readonly name: string | null }; result: Project };
    rename: { params: { readonly id: string; readonly name: string }; result: Project };
    /** Forgets the project. Its files stay where they are. */
    remove: { params: { readonly id: string }; result: void };
    /** The full order, every project id once. */
    reorder: { params: { readonly ids: readonly string[] }; result: readonly Project[] };
    pin: { params: { readonly id: string; readonly pinned: boolean }; result: Project };
    /** Marks the project as just opened. */
    touch: { params: { readonly id: string }; result: Project };
    /** Re-reads git facts and scripts from disk. */
    refresh: { params: { readonly id: string }; result: Project };
    updateSettings: {
      params: { readonly id: string; readonly settings: Partial<ProjectSettings> };
      result: Project;
    };
  };
  events: {
    changed: Project;
    removed: { readonly id: string };
  };
}
