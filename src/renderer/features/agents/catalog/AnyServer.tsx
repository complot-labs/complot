/**
 * Any tool server, at the end of Settings › Apps: by its address, with its
 * own sign-in, a key, or neither (headers then, if it needs them); or a
 * program on this computer.
 */
import { type FormEvent, useState } from 'react';
import type { AppTransportDraft } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { Segmented } from '../../../ui/Segmented';
import { Textarea } from '../../../ui/Textarea';
import { messageOf } from '../actions';
import { agentsStrings } from '../strings';
import { entryStrings } from './entries/strings';
import { keyFailureWords } from './listing';

/** `NAME=value` or `Name: value` lines as a record; lines without a name are left out. */
function pairs(text: string, separator: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(separator);
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    if (name !== '') out[name] = line.slice(at + 1).trim();
  }
  return out;
}

/** A command line split at spaces, keeping what is inside double quotes together. */
function words(line: string): string[] {
  return (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replace(/^"|"$/g, ''));
}

type SignInChoice = 'own' | 'key' | 'none';

/**
 * Any tool server: by its address, with its own sign-in, a key, or neither
 * (headers then, if it needs them); or a program on this computer.
 */
export function AnyServer({ onDone }: { readonly onDone: () => void }) {
  const s = useStrings(agentsStrings);
  const w = useStrings(entryStrings);
  const [kind, setKind] = useState<'http' | 'command'>('http');
  const [signIn, setSignIn] = useState<SignInChoice>('own');
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const [secrets, setSecrets] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<'name' | 'where' | 'key' | null>(null);
  const byKey = kind === 'http' && signIn === 'key';

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const given = name.trim();
    const target = where.trim();
    // What is missing is said for the field that lacks it, and that field is marked.
    const lacking =
      given === '' ? 'name' : target === '' ? 'where' : byKey && key.trim() === '' ? 'key' : null;
    if (lacking !== null) {
      setMissing(lacking);
      setProblem(
        lacking === 'name'
          ? s.appNeedsName
          : lacking === 'key'
            ? w.keyPaste
            : kind === 'http'
              ? s.appNeedsUrl
              : s.appNeedsCommand,
      );
      return;
    }
    setMissing(null);
    setBusy(true);
    setProblem(null);
    let work: Promise<string | null>;
    if (kind === 'command') {
      const [command = '', ...args] = words(target);
      const transport: AppTransportDraft = {
        kind: 'command',
        command,
        args,
        cwd: null,
        env: pairs(secrets, '='),
      };
      work = host.call('agents.addApp', { name: given, transport }).then(() => null);
    } else if (signIn === 'none') {
      const transport: AppTransportDraft = {
        kind: 'http',
        url: target,
        headers: pairs(secrets, ':'),
      };
      work = host.call('agents.addApp', { name: given, transport }).then(() => null);
    } else if (signIn === 'own') {
      work = host.call('agents.connectAddress', { name: given, url: target }).then(() => null);
    } else {
      work = host
        .call('agents.connectAppKey', { name: given, url: target, key: key.trim() })
        .then((result) =>
          result.failed === null ? null : keyFailureWords(result.failed, result.detail, w),
        );
    }
    work
      .then((failed) => {
        if (failed !== null) {
          setProblem(failed);
          return;
        }
        setName('');
        setWhere('');
        setSecrets('');
        setKey('');
        onDone();
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false));
  };

  // What is missing is said under the field that lacks it; anything else, above the button.
  const said = problem !== null && (
    <p className="ag-form-problem" role="alert">
      {problem}
    </p>
  );
  return (
    <form className="ag-app-add" onSubmit={submit} data-form="any-server">
      <span className="ag-detail-label">{w.anyServer}</span>
      <Segmented
        label={w.anyHow}
        value={kind}
        onValueChange={setKind}
        options={[
          { value: 'http', label: s.appHttp },
          { value: 'command', label: s.appCommand },
        ]}
      />
      <Input
        size={28}
        value={name}
        maxLength={60}
        placeholder={s.appName}
        aria-label={s.appName}
        invalid={missing === 'name'}
        onChange={(event) => setName(event.currentTarget.value)}
      />
      {missing === 'name' && said}
      <Input
        size={28}
        value={where}
        placeholder={kind === 'http' ? s.appUrl : s.appCommandLine}
        aria-label={kind === 'http' ? s.appUrl : s.appCommandLine}
        spellCheck={false}
        invalid={missing === 'where'}
        onChange={(event) => setWhere(event.currentTarget.value)}
      />
      {missing === 'where' && said}
      {kind === 'http' && (
        <Segmented
          label={w.anySignIn}
          value={signIn}
          onValueChange={setSignIn}
          options={[
            { value: 'own', label: w.anyOwn },
            { value: 'key', label: w.anyKey },
            { value: 'none', label: w.anyNone },
          ]}
        />
      )}
      {byKey && (
        <>
          <Input
            size={28}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={w.keyPaste}
            aria-label={w.key}
            invalid={missing === 'key'}
            onChange={(event) => setKey(event.currentTarget.value)}
          />
          {missing === 'key' && said}
          <span className="ag-key-help">{w.keyAddress}</span>
          <span className="ag-key-kept">{w.keyKept}</span>
        </>
      )}
      {(kind === 'command' || signIn === 'none') && (
        <Textarea
          rows={2}
          maxHeight="8rem"
          value={secrets}
          placeholder={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
          aria-label={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
          spellCheck={false}
          onChange={(event) => setSecrets(event.currentTarget.value)}
        />
      )}
      {missing === null && said}
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button type="submit" size={28} variant="primary" loading={busy} data-action="add-server">
          {kind === 'command' || signIn === 'none' ? s.appSave : w.anyConnect}
        </Button>
      </div>
    </form>
  );
}
