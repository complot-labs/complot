import { defineStrings } from '../../../shared/i18n';

/** Words of the shipping lane: the git action, its dialogs, the Changes panel and the pull request view. */
export const shipStrings = defineStrings({
  en: {
    // The git action: every label is the next real step.
    commit: 'Commit',
    commitPush: 'Commit & push',
    commitPushOpen: 'Open pull request',
    push: 'Push',
    pushOpen: 'Open pull request',
    open: 'Open pull request',
    pull: 'Pull',
    view: 'View pull request',
    merge: 'Merge',
    // The label is the outcome; the steps a press takes on the way are said on hover.
    firstCommitPush: 'Commits and pushes first',
    firstPush: 'Pushes first',
    shipCommand: 'Run next Git step',
    groupGit: 'Git',

    naming: 'Naming…',
    branching: 'Creating branch…',
    committing: 'Committing…',
    pushing: 'Pushing…',
    opening: 'Opening…',
    pulling: 'Pulling…',
    merging: 'Merging…',
    working: 'Working…',
    cancel: 'Cancel',
    cancelling: 'Cancelling…',
    cancelled: 'Cancelled',

    upToDate: 'Up to date',
    merged: 'Merged',
    closed: 'Closed',
    noRemote: 'No remote',
    gitBusy: 'Git is busy',
    conflicts: (count: number) => (count === 1 ? '1 conflict' : `${count} conflicts`),
    detached: 'Detached HEAD',
    unborn: 'No commits yet',
    diverged: 'Diverged',
    operationMerge: 'Merge in progress',
    operationRebase: 'Rebase in progress',
    operationCherryPick: 'Cherry-pick in progress',
    operationRevert: 'Revert in progress',
    operationBisect: 'Bisect in progress',
    whyUpToDate: 'Nothing to commit or push',
    whyNoRemote: 'Nothing to commit, and no remote to push to',
    whyBusy: 'Another git action is running in this repository',
    whyConflicts: 'Resolve the conflicts to continue',
    whyOperation: 'Finish or abort it to continue',
    whyDetached: 'Not on a branch. Create one to commit.',
    whyUnborn: 'Change a file to make the first commit',
    whyDiverged: (ahead: number, behind: number, upstream: string) =>
      `${ahead} ahead and ${behind} behind ${upstream}. It needs a merge or a rebase.`,
    whyMerged: (number: number) => `Pull request #${number} was merged`,
    whyClosed: (number: number) => `Pull request #${number} was closed without merging`,

    didCommit: 'Committed',
    didPush: 'Pushed',
    didCommitPush: 'Committed and pushed',
    didOpen: (number: number) => `Pull request #${number} opened`,
    didPull: 'Pulled',
    didMerge: (number: number) => `Merged #${number}`,

    changesChip: (added: number, removed: number) => `+${added} −${removed}`,
    filesChip: (count: number) => (count === 1 ? '1 file' : `${count} files`),
    viewChanges: 'View changes',
    moreActions: 'More git actions',
    menuCommit: 'Commit',
    menuNewBranch: 'New branch',
    menuDiscardAll: 'Discard all changes',
    menuAskSync: 'Ask the agent to sync',
    menuFinish: 'Finish with the agent',
    menuAbort: (operation: string) => `Abort the ${operation}`,
    archive: 'Archive',
    archived: 'Thread archived',

    toDefaultTitle: (branch: string) => `You are on ${branch}`,
    toDefaultBody: (branch: string) =>
      `Work usually goes on its own branch, so it can be reviewed before it reaches ${branch}`,
    newBranch: 'New branch',
    commitTo: (branch: string) => `Commit to ${branch}`,
    rememberChoice: 'Remember for this project',

    mergeTitle: (number: number) => `Merge pull request #${number}?`,
    mergeBody: (method: string, base: string, branch: string, deletes: boolean) =>
      deletes
        ? `${method} into ${base}. The branch ${branch} is deleted on GitHub.`
        : `${method} into ${base}`,
    methodSquash: 'Squash and merge',
    methodMerge: 'Merge commit',
    methodRebase: 'Rebase and merge',

    discardAllTitle: (count: number) =>
      count === 1 ? 'Discard the changes in 1 file?' : `Discard the changes in ${count} files?`,
    discardAllBody: (added: number, removed: number, created: number) =>
      created === 0
        ? `${added} added and ${removed} removed lines are lost. The files go back to the last commit.`
        : created === 1
          ? `${added} added and ${removed} removed lines are lost, and 1 new file is deleted. The rest goes back to the last commit.`
          : `${added} added and ${removed} removed lines are lost, and ${created} new files are deleted. The rest goes back to the last commit.`,
    discard: 'Discard',
    discarded: 'Changes discarded',

    abortTitle: (operation: string) => `Abort the ${operation}?`,
    /** `everything`: a rebase takes back every change without a commit; the others, what is staged. */
    abortBody: (operation: string, everything: boolean) =>
      everything
        ? `The branch goes back to how it was before the ${operation}. What was resolved so far is lost, and so is any other change without a commit.`
        : `The branch goes back to how it was before the ${operation}. What was resolved so far is lost, and so is any other staged change.`,
    abort: 'Abort',
    aborted: (operation: string) => `The ${operation} was aborted`,
    folderBusy: 'The agent is working in this folder',
    resolveHere: (operation: string | null) =>
      operation === null
        ? 'There are unresolved conflicts in this folder. Resolve them, keeping the intent of both sides.'
        : `There is a ${operation} in progress in this folder with unresolved conflicts. Resolve them, keeping the intent of both sides, and finish the ${operation}.`,
    finishHere: (operation: string) =>
      `There is a ${operation} in progress in this folder with no conflicts left. Check that it is right and finish the ${operation}.`,
    syncRequest: (branch: string, upstream: string) =>
      `The branch ${branch} has diverged from ${upstream}. Bring in the remote commits (rebase or merge), resolve any conflicts, and leave the branch ready to push.`,

    // Failures: what failed, and what to do.
    failed: 'It did not finish',
    failHook: 'A hook refused the commit',
    failHookDo: 'Fix what it reports, then commit again',
    failRejected: 'The push was rejected',
    failRejectedDo: 'The remote has commits this branch lacks. Pull, then push again.',
    failIdentity: 'Git does not know your name and email',
    failIdentityDo: 'Set them in Settings, then commit again',
    failAuth: 'The remote refused the sign-in',
    failAuthDo: 'Connect GitHub, or sign in to Git for this remote',
    failNetwork: 'The remote could not be reached',
    failNetworkDo: 'Check the connection and try again',
    failNotConnected: 'GitHub is not connected',
    failNotConnectedDo: 'Connect it to open the pull request',
    failForbidden: 'The GitHub sign-in lacks a permission',
    failForbiddenDo: (needed: string) =>
      needed === ''
        ? 'Connect with a sign-in that can write to this repository'
        : `It needs: ${needed}`,
    failRateLimited: 'GitHub is limiting requests',
    failRateLimitedDo: 'Try again in a few minutes',
    failNotMergeable: 'GitHub refused the merge',
    failNotMergeableDo: 'Open the pull request to see what blocks it',
    failRejectedByHost: 'GitHub refused the request',
    failBranchChanged: 'The branch changed meanwhile',
    failBranchChangedDo: 'Nothing was changed. Try again.',
    failBusy: 'Another git process is working here',
    failBusyDo: 'Wait for it to finish, then try again',
    failDiverged: 'The branch and its remote have both moved',
    failDivergedDo: 'It needs a merge or a rebase before it can be pulled',
    failConflicts: 'There are conflicts',
    failConflictsDo: 'Resolve them, then try again',
    failNothing: 'There is nothing to commit',
    failTimeout: 'Git took too long',
    failTimeoutDo: 'Try again',
    failNoRemote: 'This repository has no remote',
    failStale: 'The file changed since this diff was read',
    keptCommit: (subject: string) => `The commit “${subject}” was made`,
    keptPush: 'The branch was pushed',
    showOutput: 'Show output',
    hideOutput: 'Hide output',
    openSettings: 'Open Settings',
    connectGithub: 'Connect GitHub',
    dismiss: 'Dismiss',
    whatFailed: 'What failed',

    // Commit dialog.
    commitTitle: 'Commit',
    filesToCommit: (chosen: number, total: number) => `${chosen} of ${total} files`,
    allFiles: 'All files',
    message: 'Message',
    messagePlaceholder: 'What changed, in one line',
    writingMessage: 'Writing a message…',
    regenerate: 'Write it again',
    onBranch: (branch: string) => `On ${branch}`,
    onDefaultBranch: (branch: string) => `On ${branch}, the default branch`,
    commitOnNewBranch: 'Commit on new branch',

    // New branch dialog.
    newBranchTitle: 'New branch',
    branchName: 'Name',
    branchNamePlaceholder: 'fix-login',
    branchCarries: 'Your uncommitted changes come along',
    createBranch: 'Create branch',
    branchExists: 'A branch with that name exists',
    branchInvalid: 'That is not a valid branch name',

    // GitHub connection.
    connectTitle: 'Connect GitHub',
    connectWhy: 'Needed to open, follow and merge pull requests',
    signIn: 'Sign in to GitHub',
    // What the press does: said on hover.
    signInHow: 'Uses the sign-in this computer already has, or opens the browser',
    inBrowser: 'Continue in the browser',
    useToken: 'Use a token',
    back: 'Back',
    tokenField: 'Access token',
    tokenScopes:
      'A classic one with the scopes repo and workflow, or a fine-grained one that can write contents and pull requests',
    createToken: 'Create a token',
    connect: 'Connect',
    connectedAs: (login: string) => `Connected as ${login}`,
    viaGh: 'through the gh command line',
    viaGit: 'through Git’s saved sign-in',
    viaToken: 'with a token',
    disconnect: 'Disconnect',
    missingScopes: (scopes: string) => `Missing scopes: ${scopes}`,
    reasonInvalid: 'The sign-in stopped working. Connect again.',
    reasonSourceGone: 'The sign-in it used is gone. Connect again.',
    connectRefused: 'GitHub refused that sign-in: it is wrong, expired or revoked',
    connectNothing: 'No GitHub sign-in was found on this computer',
    connectNoStore: 'This computer has no protected storage, so a token cannot be kept',
    connectFailed: 'Could not connect',
    done: 'Done',

    // Changes panel.
    changes: 'Changes',
    scopeLabel: 'What to compare',
    scopeTurn: 'This turn',
    scopeUncommitted: 'Uncommitted',
    scopeBranch: 'Branch',
    scopeCommits: 'Commits',
    filterFiles: 'Filter files',
    files: 'Files',
    noChangesTurn: 'This turn changed no files',
    noChangesUncommitted: 'Everything is committed',
    noChangesBranch: 'This branch has no commits of its own',
    noChangesCommit: 'This commit changed no files',
    noCommits: 'No commits yet',
    noMatches: 'No file matches',
    loadFailed: 'The changes could not be read',
    retry: 'Try again',
    viewOptions: 'View options',
    wrapLines: 'Wrap long lines',
    split: 'Side by side',
    ignoreWhitespace: 'Hide whitespace changes',
    findInDiff: 'Find in diff',
    findPlaceholder: 'Find',
    findCount: (at: number, total: number) => `${at} of ${total}`,
    findNone: 'No results',
    findNext: 'Next result',
    findPrevious: 'Previous result',
    closeFind: 'Close find',
    showFiles: 'Files',
    viewed: 'Viewed',
    viewedCount: (viewed: number, total: number) => `${viewed} of ${total} viewed`,
    statusAdded: 'Added',
    statusModified: 'Modified',
    statusDeleted: 'Deleted',
    statusRenamed: 'Renamed',
    statusCopied: 'Copied',
    statusTypeChanged: 'Type changed',
    binaryFile: 'Binary file',
    tooLarge: (size: string) => `Large diff (${size})`,
    linesCount: (count: number) => `${count.toLocaleString('en')} lines`,
    loadAnyway: 'Load it',
    noTextChanges: 'No text changes',
    fileFailed: 'This file’s changes could not be read',
    renamedFrom: (path: string) => `from ${path}`,
    unchangedLines: (count: number) =>
      count === 1 ? '1 unchanged line' : `${count} unchanged lines`,
    expand: 'Show them',
    fileActions: 'File actions',
    hunkLines: (from: number, to: number) => (from === to ? `Line ${from}` : `Lines ${from}–${to}`),
    hunkActions: 'Actions for this hunk',
    stage: 'Stage',
    unstage: 'Unstage',
    stageHunk: 'Stage hunk',
    unstageHunk: 'Unstage hunk',
    discardFile: 'Discard changes',
    discardHunk: 'Discard hunk',
    openInEditor: 'Open in editor',
    copyPath: 'Copy path',
    pathCopied: 'Path copied',
    staged: 'Staged',
    discardFileTitle: (path: string) => `Discard the changes in ${path}?`,
    discardFileBody: (added: number, removed: number) =>
      `${added} added and ${removed} removed lines are lost. The file goes back to the last commit.`,
    discardNewFileBody: 'The file is new: it is deleted (to the recycle bin when possible)',
    discardHunkTitle: (path: string) => `Discard this hunk of ${path}?`,
    discardHunkBody: (added: number, removed: number) =>
      `${added} added and ${removed} removed lines of this hunk are lost. The rest of the file stays.`,
    couldNot: 'That could not be done',
    openFailed: 'The file could not be opened',
    undoTurn: 'Undo this turn’s changes',
    undoTurnShort: 'Undo this turn',
    undoTurnTitle: 'Undo the changes of this turn?',
    /** `changed` files existed before the turn; `created` ones did not. */
    undoTurnBody: (changed: number, created: number) => {
      const back =
        changed === 0
          ? ''
          : changed === 1
            ? '1 file goes back to how it was before the turn. What changed in it since goes too.'
            : `${changed} files go back to how they were before the turn. What changed in them since goes too.`;
      const gone =
        created === 0
          ? ''
          : created === 1
            ? '1 file the turn created goes to the recycle bin'
            : `${created} files the turn created go to the recycle bin`;
      // One sentence stands without its period; after others it takes one.
      return back === '' ? gone : gone === '' ? back : `${back} ${gone}.`;
    },
    undo: 'Undo',
    turnUndone: (restored: number, removed: number) =>
      [
        restored === 0 ? '' : restored === 1 ? '1 file restored' : `${restored} files restored`,
        removed === 0 ? '' : removed === 1 ? '1 file removed' : `${removed} files removed`,
      ]
        .filter((part) => part !== '')
        .join(', '),
    turnUndoneTag: 'Undone',
    redo: 'Redo',
    // Every file of the turn was already put back by hand: the undo has nothing left to do.
    nothingToUndo: 'The files are already as before the turn',
    backToCommits: 'All commits',

    // Review notes.
    addNote: 'Add a note',
    noteOn: (path: string, start: number, end: number) =>
      start === end ? `${path}:${start}` : `${path}:${start}–${end}`,
    noteOnRemoved: (path: string, start: number, end: number) =>
      start === end ? `${path}:${start}, removed` : `${path}:${start}–${end}, removed`,
    notePlaceholder: 'What should change here?',
    noteKeep: 'Add note',
    noteSave: 'Save',
    editNote: 'Edit note',
    removeNote: 'Remove note',
    notesTitle: 'Notes',
    notesCount: (count: number) => (count === 1 ? '1 note' : `${count} notes`),
    notesToMessage: 'Add to message',
    notesSend: 'Send now',
    notesFull: (max: number) => `A thread holds ${max} notes at most`,

    // Pull request view.
    pullRequest: 'Pull request',
    prOpen: 'Open',
    prDraft: 'Draft',
    prMerged: 'Merged',
    prClosed: 'Closed',
    openOnGithub: 'Open on GitHub',
    checks: 'Checks',
    noChecks: 'No checks ran on this commit',
    checksSummary: (passed: number, failed: number, pending: number) => {
      const parts: string[] = [];
      if (failed > 0) parts.push(`${failed} failed`);
      if (pending > 0) parts.push(`${pending} running`);
      if (passed > 0) parts.push(`${passed} passed`);
      return parts.join(' · ');
    },
    checkQueued: 'Queued',
    checkRunning: 'Running',
    checkPassed: 'Passed',
    checkFailed: 'Failed',
    checkCancelled: 'Cancelled',
    checkSkipped: 'Skipped',
    checkNeutral: 'Neutral',
    fixWithAgent: 'Fix with the agent',
    fixAll: 'Fix it all',
    sendAgain: 'Send again',
    failedChecks: (count: number) => (count === 1 ? '1 failed check' : `${count} failed checks`),
    reviewsCount: (count: number) => (count === 1 ? '1 review' : `${count} reviews`),
    commentsCount: (count: number) => (count === 1 ? '1 comment' : `${count} comments`),
    // Everything open on the pull request, as one message to the agent.
    workIntro: (number: number, url: string) => `This is open on pull request #${number} (${url}).`,
    workConflicts: (base: string) =>
      `It has conflicts with ${base}. Bring ${base} into this branch and resolve them, keeping the intent of both sides.`,
    workCheck: (name: string) => `The check “${name}” fails`,
    workReview: (author: string) => `${author} reviewed it`,
    workThread: (author: string, where: string) => `${author} on ${where}`,
    workComment: (author: string) => `${author} commented`,
    workEnd: 'Address it, then commit and push to the same branch.',
    sentToAgent: 'Sent to the agent',
    checkPage: 'Open the check on GitHub',
    conversation: 'Conversation',
    reviewApproved: 'approved',
    reviewChanges: 'requested changes',
    reviewCommented: 'reviewed',
    reviewDismissed: 'review dismissed',
    noConversation: 'No reviews or comments yet',
    outdated: 'Outdated',
    reply: 'Reply',
    replyPlaceholder: 'Write a reply',
    commentPlaceholder: 'Write a comment',
    comment: 'Comment',
    sendToAgent: 'Send to the agent',
    mergeHeadChanged: 'New commits arrived since this was read. Nothing was merged; look again.',
    mergeMethodRefused: 'The repository does not allow that way of merging',
    someone: 'Someone',
    resolveWithAgent: 'Resolve with the agent',
    // The card at the top: where the pull request stands, in one line.
    nextConflicts: (base: string) => `Conflicts with ${base}`,
    nextChecksFailed: (count: number) =>
      count === 1 ? 'A check failed' : `${count} checks failed`,
    nextWorking: 'The agent is on it',
    nextNotPushed: 'Changes here are not in the pull request yet',
    nextBehind: (base: string) => `Behind ${base}`,
    nextChecksRunning: 'Checks are running',
    nextWaiting: 'Merges when the checks pass',
    nextSettling: 'Reading the checks',
    nextReady: 'Ready to merge',
    nextAnswered: 'The requested changes are in',
    askedChanges: (who: string) => `Asked for by ${who}`,
    askAgain: 'Ask for another review',
    waitingFor: (who: string) => `Waiting for ${who}`,
    checksOf: (passed: number, total: number) => `${passed} of ${total} passed`,
    allPassed: (count: number) => (count === 1 ? 'The check passed' : `All ${count} checks passed`),
    approvedBy: (who: string) => `approved by ${who}`,
    mergeWhenPassed: 'Merge when the checks pass',
    mergeWhenTitle: (number: number) => `Merge pull request #${number} when its checks pass?`,
    /** What the merge does, and that it is for the commit on screen. */
    mergeWhenBody: (method: string, base: string, branch: string, deletes: boolean) =>
      deletes
        ? `${method} into ${base}. The branch ${branch} is deleted on GitHub. A new commit cancels it.`
        : `${method} into ${base}. A new commit cancels it.`,
    keepOpen: 'Do not merge',
    moreChecks: (count: number) => (count === 1 ? '1 more check' : `${count} more checks`),
    moreOnPr: 'More',
    copyLink: 'Copy link',
    linkCopied: 'Link copied',
    pullNumber: (number: number) => `Pull request #${number}`,
    updateBranch: 'Update branch',
    branchUpdated: 'Branch updated',
    readyForReview: 'Ready for review',
    closePr: 'Close pull request',
    closePrTitle: (number: number) => `Close pull request #${number}?`,
    closePrBody: 'It is closed without merging. The branch and its commits stay.',
    blockedDraft: 'It is a draft',
    blockedConflicts: 'It has conflicts',
    blockedChecksFailed: 'A check failed',
    blockedChecksPending: 'Checks are still running',
    blockedChangesRequested: 'A reviewer requested changes',
    blockedReviewRequired: 'It needs an approving review',
    blockedBlocked: 'A rule of the repository blocks it',
    blockedUnknown: 'GitHub is still working out whether it can merge',
    blockedClosed: 'It is closed',
    closedLine: 'Closed without merging',
    archiveThread: 'Archive thread',
    autoFix: 'Fix what fails by itself',
    autoFixTip: (limit: number) =>
      limit === 1
        ? 'Failed checks and requested changes go to the agent, once until the next message here'
        : `Failed checks and requested changes go to the agent, at most ${limit} times in a row`,
    turnOn: 'Turn on',
    notNow: 'Not now',
    woke: 'Woke the agent',
    wokeForChecks: (names: string) => `Woke the agent: ${names} failed`,
    wokeForReview: (who: string) => `Woke the agent: ${who} requested changes`,
    watchOff: 'Do nothing',
    watchNotify: 'Notify me',
    watchWake: 'Fix it by itself',
    watchLimit: (limit: number) =>
      `The agent was woken ${limit} times in a row. Write in the thread to let it be woken again.`,
    prNotConnected: 'Connect GitHub to see this pull request',
    prLoadFailed: 'The pull request could not be read',
    refresh: 'Refresh',
    commentFailed: 'The comment was not sent',

    // Settings.
    settingsCard: 'Shipping',
    settingWatch: 'Pull request needs attention',
    settingWatchTip:
      'What a new pull request starts with when a check fails or a review asks for changes',
    settingMaxWakes: 'Wake-ups in a row',
    settingMaxWakesTip:
      'After this many the agent is not woken again until you write in the thread',
    settingArchive: 'Archive thread when merged',
    settingTools: 'Pull request tools',
    settingToolsTip: 'Read the thread’s pull request, open one, reply to a review comment',
    settingDefaultBranch: 'Remembered choices for the default branch',
    forget: 'Forget',
    rememberedCount: (count: number) => (count === 1 ? '1 project' : `${count} projects`),
  },
  es: {
    commit: 'Hacer commit',
    commitPush: 'Hacer commit y push',
    commitPushOpen: 'Abrir pull request',
    push: 'Hacer push',
    pushOpen: 'Abrir pull request',
    open: 'Abrir pull request',
    pull: 'Hacer pull',
    view: 'Ver pull request',
    merge: 'Fusionar',
    firstCommitPush: 'Antes hace commit y push',
    firstPush: 'Antes hace push',
    shipCommand: 'Ejecutar el siguiente paso de Git',
    groupGit: 'Git',

    naming: 'Nombrando…',
    branching: 'Creando rama…',
    committing: 'Haciendo commit…',
    pushing: 'Haciendo push…',
    opening: 'Abriendo…',
    pulling: 'Haciendo pull…',
    merging: 'Fusionando…',
    working: 'Trabajando…',
    cancel: 'Cancelar',
    cancelling: 'Cancelando…',
    cancelled: 'Cancelado',

    upToDate: 'Al día',
    merged: 'Fusionado',
    closed: 'Cerrado',
    noRemote: 'Sin remoto',
    gitBusy: 'Git está ocupado',
    conflicts: (count: number) => (count === 1 ? '1 conflicto' : `${count} conflictos`),
    detached: 'HEAD separado',
    unborn: 'Aún sin commits',
    diverged: 'Divergió',
    operationMerge: 'Merge en curso',
    operationRebase: 'Rebase en curso',
    operationCherryPick: 'Cherry-pick en curso',
    operationRevert: 'Revert en curso',
    operationBisect: 'Bisect en curso',
    whyUpToDate: 'Nada para hacer commit ni push',
    whyNoRemote: 'No hay nada para hacer commit ni un remoto para hacer push',
    whyBusy: 'Otra acción de git está en marcha en este repositorio',
    whyConflicts: 'Resolver los conflictos para continuar',
    whyOperation: 'Terminarlo o abortarlo para continuar',
    whyDetached: 'No hay rama activa. Crear una para hacer commit.',
    whyUnborn: 'Cambiar un archivo para hacer el primer commit',
    whyDiverged: (ahead: number, behind: number, upstream: string) =>
      `${ahead} por delante y ${behind} por detrás de ${upstream}. Hace falta un merge o un rebase.`,
    whyMerged: (number: number) => `El pull request #${number} se fusionó`,
    whyClosed: (number: number) => `El pull request #${number} se cerró sin fusionar`,

    didCommit: 'Commit hecho',
    didPush: 'Push hecho',
    didCommitPush: 'Commit y push hechos',
    didOpen: (number: number) => `Pull request #${number} abierto`,
    didPull: 'Pull hecho',
    didMerge: (number: number) => `#${number} fusionado`,

    changesChip: (added: number, removed: number) => `+${added} −${removed}`,
    filesChip: (count: number) => (count === 1 ? '1 archivo' : `${count} archivos`),
    viewChanges: 'Ver cambios',
    moreActions: 'Git',
    menuCommit: 'Hacer commit',
    menuNewBranch: 'Nueva rama',
    menuDiscardAll: 'Descartar todos los cambios',
    menuAskSync: 'Pedir al agente que sincronice',
    menuFinish: 'Terminar con el agente',
    menuAbort: (operation: string) => `Abortar el ${operation}`,
    archive: 'Archivar',
    archived: 'Hilo archivado',

    toDefaultTitle: (branch: string) => `La rama actual es ${branch}`,
    toDefaultBody: (branch: string) =>
      `El trabajo suele ir en su propia rama, para revisarlo antes de que llegue a ${branch}`,
    newBranch: 'Nueva rama',
    commitTo: (branch: string) => `Commit en ${branch}`,
    rememberChoice: 'Recordar para este proyecto',

    mergeTitle: (number: number) => `¿Fusionar el pull request #${number}?`,
    mergeBody: (method: string, base: string, branch: string, deletes: boolean) =>
      deletes
        ? `${method} en ${base}. La rama ${branch} se elimina en GitHub.`
        : `${method} en ${base}`,
    methodSquash: 'Squash y merge',
    methodMerge: 'Commit de merge',
    methodRebase: 'Rebase y merge',

    discardAllTitle: (count: number) =>
      count === 1
        ? '¿Descartar los cambios de 1 archivo?'
        : `¿Descartar los cambios de ${count} archivos?`,
    discardAllBody: (added: number, removed: number, created: number) =>
      created === 0
        ? `Se pierden ${added} líneas agregadas y ${removed} quitadas. Los archivos vuelven al último commit.`
        : created === 1
          ? `Se pierden ${added} líneas agregadas y ${removed} quitadas, y se elimina 1 archivo nuevo. El resto vuelve al último commit.`
          : `Se pierden ${added} líneas agregadas y ${removed} quitadas, y se eliminan ${created} archivos nuevos. El resto vuelve al último commit.`,
    discard: 'Descartar',
    discarded: 'Cambios descartados',

    abortTitle: (operation: string) => `¿Abortar el ${operation}?`,
    abortBody: (operation: string, everything: boolean) =>
      everything
        ? `La rama vuelve a como estaba antes del ${operation}. Se pierde lo resuelto hasta ahora y cualquier otro cambio sin commit.`
        : `La rama vuelve a como estaba antes del ${operation}. Se pierde lo resuelto hasta ahora y cualquier otro cambio preparado.`,
    abort: 'Abortar',
    aborted: (operation: string) => `Se abortó el ${operation}`,
    folderBusy: 'El agente está trabajando en esta carpeta',
    resolveHere: (operation: string | null) =>
      operation === null
        ? 'Hay conflictos sin resolver en esta carpeta. Resuélvelos conservando la intención de ambos lados.'
        : `Hay un ${operation} en curso en esta carpeta con conflictos sin resolver. Resuélvelos conservando la intención de ambos lados y termina el ${operation}.`,
    finishHere: (operation: string) =>
      `Hay un ${operation} en curso en esta carpeta sin conflictos pendientes. Comprueba que esté bien y termina el ${operation}.`,
    syncRequest: (branch: string, upstream: string) =>
      `La rama ${branch} divergió de ${upstream}. Trae los commits del remoto (rebase o merge), resuelve los conflictos y deja la rama lista para hacer push.`,

    failed: 'No terminó',
    failHook: 'Un hook rechazó el commit',
    failHookDo: 'Arreglar lo que informa y volver a hacer commit',
    failRejected: 'El push fue rechazado',
    failRejectedDo:
      'El remoto tiene commits que esta rama no tiene. Hacer pull y volver a hacer push.',
    failIdentity: 'Git no conoce el nombre ni el correo',
    failIdentityDo: 'Definirlos en Configuración y volver a hacer commit',
    failAuth: 'El remoto rechazó la sesión',
    failAuthDo: 'Conectar GitHub, o iniciar sesión en Git para este remoto',
    failNetwork: 'No se pudo llegar al remoto',
    failNetworkDo: 'Revisar la conexión y volver a intentarlo',
    failNotConnected: 'GitHub no está conectado',
    failNotConnectedDo: 'Conectarlo para abrir el pull request',
    failForbidden: 'A la sesión de GitHub le falta un permiso',
    failForbiddenDo: (needed: string) =>
      needed === ''
        ? 'Conectar con una sesión que pueda escribir en este repositorio'
        : `Necesita: ${needed}`,
    failRateLimited: 'GitHub está limitando las solicitudes',
    failRateLimitedDo: 'Volver a intentarlo en unos minutos',
    failNotMergeable: 'GitHub rechazó la fusión',
    failNotMergeableDo: 'Abrir el pull request para ver qué lo bloquea',
    failRejectedByHost: 'GitHub rechazó la solicitud',
    failBranchChanged: 'La rama cambió entretanto',
    failBranchChangedDo: 'No se cambió nada. Se puede volver a intentar.',
    failBusy: 'Otro proceso de git está trabajando aquí',
    failBusyDo: 'Esperar a que termine y volver a intentarlo',
    failDiverged: 'La rama y su remoto se movieron los dos',
    failDivergedDo: 'Hace falta un merge o un rebase antes de hacer pull',
    failConflicts: 'Hay conflictos',
    failConflictsDo: 'Resolverlos y volver a intentarlo',
    failNothing: 'No hay nada para hacer commit',
    failTimeout: 'Git tardó demasiado',
    failTimeoutDo: 'Volver a intentarlo',
    failNoRemote: 'Este repositorio no tiene remoto',
    failStale: 'El archivo cambió desde que se leyó este diff',
    keptCommit: (subject: string) => `El commit «${subject}» quedó hecho`,
    keptPush: 'Se hizo push de la rama',
    showOutput: 'Ver la salida',
    hideOutput: 'Ocultar la salida',
    openSettings: 'Abrir Configuración',
    connectGithub: 'Conectar GitHub',
    dismiss: 'Cerrar',
    whatFailed: 'Qué falló',

    commitTitle: 'Commit',
    filesToCommit: (chosen: number, total: number) => `${chosen} de ${total} archivos`,
    allFiles: 'Todos los archivos',
    message: 'Mensaje',
    messagePlaceholder: 'Qué cambió, en una línea',
    writingMessage: 'Escribiendo un mensaje…',
    regenerate: 'Escribirlo de nuevo',
    onBranch: (branch: string) => `En ${branch}`,
    onDefaultBranch: (branch: string) => `En ${branch}, la rama por defecto`,
    commitOnNewBranch: 'Hacer commit en una rama nueva',

    newBranchTitle: 'Nueva rama',
    branchName: 'Nombre',
    branchNamePlaceholder: 'arreglar-login',
    branchCarries: 'Los cambios sin commit pasan a la rama nueva',
    createBranch: 'Crear rama',
    branchExists: 'Ya existe una rama con ese nombre',
    branchInvalid: 'Ese no es un nombre de rama válido',

    connectTitle: 'Conectar GitHub',
    connectWhy: 'Hace falta para abrir, seguir y fusionar pull requests',
    signIn: 'Iniciar sesión en GitHub',
    signInHow: 'Usa la sesión que este equipo ya tiene, o abre el navegador',
    inBrowser: 'Continuar en el navegador',
    useToken: 'Usar un token',
    back: 'Atrás',
    tokenField: 'Token de acceso',
    tokenScopes:
      'Uno clásico con los scopes repo y workflow, o uno detallado que pueda escribir contenidos y pull requests',
    createToken: 'Crear un token',
    connect: 'Conectar',
    connectedAs: (login: string) => `Conectado como ${login}`,
    viaGh: 'a través de la línea de comandos gh',
    viaGit: 'a través de la sesión guardada de Git',
    viaToken: 'con un token',
    disconnect: 'Desconectar',
    missingScopes: (scopes: string) => `Faltan scopes: ${scopes}`,
    reasonInvalid: 'La sesión dejó de funcionar. Hay que conectar de nuevo.',
    reasonSourceGone: 'La sesión que usaba ya no está. Hay que conectar de nuevo.',
    connectRefused: 'GitHub rechazó esa sesión: es incorrecta, venció o fue revocada',
    connectNothing: 'No se encontró una sesión de GitHub en este equipo',
    connectNoStore:
      'Este equipo no tiene almacenamiento protegido, así que no se puede guardar un token',
    connectFailed: 'No se pudo conectar',
    done: 'Listo',

    changes: 'Cambios',
    scopeLabel: 'Qué comparar',
    scopeTurn: 'Este turno',
    scopeUncommitted: 'Sin commit',
    scopeBranch: 'Rama',
    scopeCommits: 'Commits',
    filterFiles: 'Filtrar archivos',
    files: 'Archivos',
    noChangesTurn: 'Este turno no cambió archivos',
    noChangesUncommitted: 'No hay cambios sin commit',
    noChangesBranch: 'Esta rama no tiene commits propios',
    noChangesCommit: 'Este commit no cambió archivos',
    noCommits: 'Aún sin commits',
    noMatches: 'Ningún archivo coincide',
    loadFailed: 'No se pudieron leer los cambios',
    retry: 'Reintentar',
    viewOptions: 'Opciones de vista',
    wrapLines: 'Ajustar líneas largas',
    split: 'Lado a lado',
    ignoreWhitespace: 'Ocultar cambios de espacios',
    findInDiff: 'Buscar en el diff',
    findPlaceholder: 'Buscar',
    findCount: (at: number, total: number) => `${at} de ${total}`,
    findNone: 'Sin resultados',
    findNext: 'Resultado siguiente',
    findPrevious: 'Resultado anterior',
    closeFind: 'Cerrar la búsqueda',
    showFiles: 'Archivos',
    viewed: 'Visto',
    viewedCount: (viewed: number, total: number) => `${viewed} de ${total} vistos`,
    statusAdded: 'Agregado',
    statusModified: 'Modificado',
    statusDeleted: 'Eliminado',
    statusRenamed: 'Renombrado',
    statusCopied: 'Copiado',
    statusTypeChanged: 'Cambió de tipo',
    binaryFile: 'Archivo binario',
    tooLarge: (size: string) => `Diff grande (${size})`,
    linesCount: (count: number) => `${count.toLocaleString('es')} líneas`,
    loadAnyway: 'Cargarlo',
    noTextChanges: 'Sin cambios de texto',
    fileFailed: 'No se pudieron leer los cambios de este archivo',
    renamedFrom: (path: string) => `desde ${path}`,
    unchangedLines: (count: number) =>
      count === 1 ? '1 línea sin cambios' : `${count} líneas sin cambios`,
    expand: 'Mostrarlas',
    fileActions: 'Acciones del archivo',
    hunkLines: (from: number, to: number) =>
      from === to ? `Línea ${from}` : `Líneas ${from}–${to}`,
    hunkActions: 'Acciones de este bloque',
    stage: 'Preparar',
    unstage: 'Quitar de preparados',
    stageHunk: 'Preparar bloque',
    unstageHunk: 'Quitar bloque de preparados',
    discardFile: 'Descartar cambios',
    discardHunk: 'Descartar bloque',
    openInEditor: 'Abrir en el editor',
    copyPath: 'Copiar ruta',
    pathCopied: 'Ruta copiada',
    staged: 'Preparado',
    discardFileTitle: (path: string) => `¿Descartar los cambios de ${path}?`,
    discardFileBody: (added: number, removed: number) =>
      `Se pierden ${added} líneas agregadas y ${removed} quitadas. El archivo vuelve al último commit.`,
    discardNewFileBody: 'El archivo es nuevo: se elimina (a la papelera cuando es posible)',
    discardHunkTitle: (path: string) => `¿Descartar este bloque de ${path}?`,
    discardHunkBody: (added: number, removed: number) =>
      `Se pierden ${added} líneas agregadas y ${removed} quitadas de este bloque. El resto del archivo se queda.`,
    couldNot: 'No se pudo hacer',
    openFailed: 'No se pudo abrir el archivo',
    undoTurn: 'Deshacer los cambios de este turno',
    undoTurnShort: 'Deshacer este turno',
    undoTurnTitle: '¿Deshacer los cambios de este turno?',
    undoTurnBody: (changed: number, created: number) => {
      const back =
        changed === 0
          ? ''
          : changed === 1
            ? '1 archivo vuelve a como estaba antes del turno. Lo que cambió en él desde entonces se va también.'
            : `${changed} archivos vuelven a como estaban antes del turno. Lo que cambió en ellos desde entonces se va también.`;
      const gone =
        created === 0
          ? ''
          : created === 1
            ? '1 archivo que creó el turno va a la papelera de reciclaje'
            : `${created} archivos que creó el turno van a la papelera de reciclaje`;
      return back === '' ? gone : gone === '' ? back : `${back} ${gone}.`;
    },
    undo: 'Deshacer',
    turnUndone: (restored: number, removed: number) =>
      [
        restored === 0
          ? ''
          : restored === 1
            ? '1 archivo restaurado'
            : `${restored} archivos restaurados`,
        removed === 0 ? '' : removed === 1 ? '1 archivo quitado' : `${removed} archivos quitados`,
      ]
        .filter((part) => part !== '')
        .join(', '),
    turnUndoneTag: 'Deshecho',
    redo: 'Rehacer',
    nothingToUndo: 'Los archivos ya están como antes del turno',
    backToCommits: 'Todos los commits',

    addNote: 'Agregar una nota',
    noteOn: (path: string, start: number, end: number) =>
      start === end ? `${path}:${start}` : `${path}:${start}–${end}`,
    noteOnRemoved: (path: string, start: number, end: number) =>
      start === end ? `${path}:${start}, quitada` : `${path}:${start}–${end}, quitadas`,
    notePlaceholder: '¿Qué debería cambiar aquí?',
    noteKeep: 'Agregar nota',
    noteSave: 'Guardar',
    editNote: 'Editar nota',
    removeNote: 'Quitar nota',
    notesTitle: 'Notas',
    notesCount: (count: number) => (count === 1 ? '1 nota' : `${count} notas`),
    notesToMessage: 'Agregar al mensaje',
    notesSend: 'Enviar ahora',
    notesFull: (max: number) => `Un hilo guarda ${max} notas como máximo`,

    pullRequest: 'Pull request',
    prOpen: 'Abierto',
    prDraft: 'Borrador',
    prMerged: 'Fusionado',
    prClosed: 'Cerrado',
    openOnGithub: 'Abrir en GitHub',
    checks: 'Verificaciones',
    noChecks: 'No corrió ninguna verificación en este commit',
    checksSummary: (passed: number, failed: number, pending: number) => {
      const parts: string[] = [];
      if (failed > 0) parts.push(`${failed} fallaron`);
      if (pending > 0) parts.push(`${pending} en curso`);
      if (passed > 0) parts.push(`${passed} pasaron`);
      return parts.join(' · ');
    },
    checkQueued: 'En cola',
    checkRunning: 'En curso',
    checkPassed: 'Pasó',
    checkFailed: 'Falló',
    checkCancelled: 'Cancelada',
    checkSkipped: 'Omitida',
    checkNeutral: 'Neutral',
    fixWithAgent: 'Arreglar con el agente',
    fixAll: 'Arreglar todo',
    sendAgain: 'Enviar de nuevo',
    failedChecks: (count: number) =>
      count === 1 ? '1 verificación fallida' : `${count} verificaciones fallidas`,
    reviewsCount: (count: number) => (count === 1 ? '1 revisión' : `${count} revisiones`),
    commentsCount: (count: number) => (count === 1 ? '1 comentario' : `${count} comentarios`),
    workIntro: (number: number, url: string) =>
      `Esto está pendiente en el pull request #${number} (${url}).`,
    workConflicts: (base: string) =>
      `Tiene conflictos con ${base}. Trae ${base} a esta rama y resuélvelos conservando la intención de ambos lados.`,
    workCheck: (name: string) => `La verificación «${name}» falla`,
    workReview: (author: string) => `${author} lo revisó`,
    workThread: (author: string, where: string) => `${author} en ${where}`,
    workComment: (author: string) => `${author} comentó`,
    workEnd: 'Atiéndelo, después haz commit y push a la misma rama.',
    sentToAgent: 'Enviado al agente',
    checkPage: 'Abrir la verificación en GitHub',
    conversation: 'Conversación',
    reviewApproved: 'aprobó',
    reviewChanges: 'pidió cambios',
    reviewCommented: 'revisó',
    reviewDismissed: 'revisión descartada',
    noConversation: 'Aún sin revisiones ni comentarios',
    outdated: 'Desactualizado',
    reply: 'Responder',
    replyPlaceholder: 'Escribir una respuesta',
    commentPlaceholder: 'Escribir un comentario',
    comment: 'Comentar',
    sendToAgent: 'Enviar al agente',
    mergeHeadChanged:
      'Llegaron commits nuevos desde que se leyó. No se fusionó nada; conviene mirar de nuevo.',
    mergeMethodRefused: 'El repositorio no permite esa forma de fusionar',
    someone: 'Alguien',
    resolveWithAgent: 'Resolver con el agente',
    nextConflicts: (base: string) => `Conflictos con ${base}`,
    nextChecksFailed: (count: number) =>
      count === 1 ? 'Falló una verificación' : `Fallaron ${count} verificaciones`,
    nextWorking: 'El agente se está ocupando',
    nextNotPushed: 'Hay cambios que aún no están en el pull request',
    nextBehind: (base: string) => `Por detrás de ${base}`,
    nextChecksRunning: 'Las verificaciones están en curso',
    nextWaiting: 'Se fusiona cuando pasen las verificaciones',
    nextSettling: 'Leyendo las verificaciones',
    nextReady: 'Listo para fusionar',
    nextAnswered: 'Los cambios pedidos ya están',
    askedChanges: (who: string) => `Los pidió ${who}`,
    askAgain: 'Pedir otra revisión',
    waitingFor: (who: string) => `A la espera de ${who}`,
    checksOf: (passed: number, total: number) => `${passed} de ${total} pasaron`,
    allPassed: (count: number) =>
      count === 1 ? 'Pasó la verificación' : `Pasaron las ${count} verificaciones`,
    approvedBy: (who: string) => `aprobado por ${who}`,
    mergeWhenPassed: 'Fusionar cuando pasen',
    mergeWhenTitle: (number: number) =>
      `¿Fusionar el pull request #${number} cuando pasen sus verificaciones?`,
    mergeWhenBody: (method: string, base: string, branch: string, deletes: boolean) =>
      deletes
        ? `${method} en ${base}. La rama ${branch} se elimina en GitHub. Un commit nuevo lo cancela.`
        : `${method} en ${base}. Un commit nuevo lo cancela.`,
    keepOpen: 'No fusionar',
    moreChecks: (count: number) =>
      count === 1 ? '1 verificación más' : `${count} verificaciones más`,
    moreOnPr: 'Más',
    copyLink: 'Copiar enlace',
    linkCopied: 'Enlace copiado',
    pullNumber: (number: number) => `Pull request #${number}`,
    updateBranch: 'Actualizar rama',
    branchUpdated: 'Rama actualizada',
    readyForReview: 'Listo para revisión',
    closePr: 'Cerrar pull request',
    closePrTitle: (number: number) => `¿Cerrar el pull request #${number}?`,
    closePrBody: 'Se cierra sin fusionar. La rama y sus commits se quedan.',
    blockedDraft: 'Es un borrador',
    blockedConflicts: 'Tiene conflictos',
    blockedChecksFailed: 'Falló una verificación',
    blockedChecksPending: 'Las verificaciones siguen en curso',
    blockedChangesRequested: 'Un revisor pidió cambios',
    blockedReviewRequired: 'Necesita una revisión que apruebe',
    blockedBlocked: 'Una regla del repositorio lo bloquea',
    blockedUnknown: 'GitHub aún está calculando si se puede fusionar',
    blockedClosed: 'Está cerrado',
    closedLine: 'Cerrado sin fusionar',
    archiveThread: 'Archivar hilo',
    autoFix: 'Arreglar solo lo que falle',
    autoFixTip: (limit: number) =>
      limit === 1
        ? 'Las verificaciones fallidas y los cambios pedidos van al agente, una vez hasta el próximo mensaje aquí'
        : `Las verificaciones fallidas y los cambios pedidos van al agente, como máximo ${limit} veces seguidas`,
    turnOn: 'Activar',
    notNow: 'Ahora no',
    woke: 'Se despertó al agente',
    wokeForChecks: (names: string) => `Se despertó al agente: falló ${names}`,
    wokeForReview: (who: string) => `Se despertó al agente: ${who} pidió cambios`,
    watchOff: 'No hacer nada',
    watchNotify: 'Avisar',
    watchWake: 'Arreglarlo solo',
    watchLimit: (limit: number) =>
      `Se despertó al agente ${limit} veces seguidas. Al escribir en el hilo se le puede despertar de nuevo.`,
    prNotConnected: 'Conectar GitHub para ver este pull request',
    prLoadFailed: 'No se pudo leer el pull request',
    refresh: 'Actualizar',
    commentFailed: 'El comentario no se envió',

    settingsCard: 'Envío',
    settingWatch: 'Cuando un pull request requiere atención',
    settingWatchTip:
      'Con qué empieza un pull request nuevo cuando falla una verificación o se piden cambios',
    settingMaxWakes: 'Mensajes automáticos seguidos',
    settingMaxWakesTip:
      'Pasado este número no se despierta al agente hasta que alguien escriba en el hilo',
    settingArchive: 'Archivar el hilo al fusionar',
    settingTools: 'Herramientas de pull request',
    settingToolsTip:
      'Leer el pull request del hilo, abrir uno, responder a un comentario de revisión',
    settingDefaultBranch: 'Elecciones recordadas para la rama por defecto',
    forget: 'Olvidar',
    rememberedCount: (count: number) => (count === 1 ? '1 proyecto' : `${count} proyectos`),
  },
});

export type ShipWords = (typeof shipStrings)['en'];
