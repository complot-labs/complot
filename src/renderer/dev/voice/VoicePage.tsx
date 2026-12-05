import { useRef, useState } from 'react';
import { Composer, type ComposerHandle } from '../../features/composer';
import { MicButton } from '../../features/voice/MicButton';
import { RecorderStrip } from '../../features/voice/RecorderStrip';
import { useDictation } from '../../features/voice/useDictation';
import { VoiceSettings } from '../../features/voice/VoiceSettings';
import { Button } from '../../ui';
import { CONTROLS, PROVIDERS } from '../composer/fixtures';
import { Page, Section } from '../gallery/parts';

/** A composer that dictates, a plain text box that dictates, and the voice settings. */
export function VoicePage() {
  // The settings hold a live meter, which opens the microphone: hide them to test a take alone.
  const [settings, setSettings] = useState(true);
  return (
    <Page
      title="Voice"
      lead="Dictation in a composer and in a plain text box, over the real speech process. Text is inserted at the caret."
    >
      <Section
        title="Composer"
        note="The microphone and the recorder strip in the composer's slots."
      >
        <ComposerDemo />
      </Section>
      <Section title="Text box" note="Any input can take dictation: the hook only hands over text.">
        <TextBoxDemo />
      </Section>
      <Section title="Settings" note="The component the settings dialog shows for Voice.">
        <div className="flex max-w-[720px] flex-col gap-12">
          <Button size={28} className="self-start" onClick={() => setSettings((on) => !on)}>
            {settings ? 'Hide settings' : 'Show settings'}
          </Button>
          {settings && <VoiceSettings />}
        </div>
      </Section>
    </Page>
  );
}

function ComposerDemo() {
  const composer = useRef<ComposerHandle>(null);
  const [sent, setSent] = useState<string[]>([]);
  const dictation = useDictation({ onText: (text) => composer.current?.insertText(text) });
  return (
    <div data-specimen="voice-composer" className="flex flex-col gap-8">
      <Composer
        ref={composer}
        threadId="voice-dev"
        providers={PROVIDERS}
        providerId="claude"
        controls={CONTROLS.claude}
        onControlChange={() => undefined}
        onSend={(message) => setSent((before) => [message.text, ...before].slice(0, 5))}
        microphone={<MicButton dictation={dictation} />}
        recording={dictation.active ? <RecorderStrip dictation={dictation} /> : undefined}
      />
      {dictation.partial !== '' && (
        <p className="text-meta text-ink-3" data-voice-partial="">
          {dictation.partial}
        </p>
      )}
      {sent.map((text, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a short log, newest first
        <p key={index} className="text-meta text-ink-2">
          {text}
        </p>
      ))}
    </div>
  );
}

function TextBoxDemo() {
  const box = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState('');
  const dictation = useDictation({
    onText: (text) => {
      const element = box.current;
      if (element === null) return;
      const start = element.selectionStart;
      const end = element.selectionEnd;
      const before = element.value.slice(0, start);
      const spaced = before === '' || /\s$/.test(before) ? text : ` ${text}`;
      setValue(before + spaced + element.value.slice(end));
      requestAnimationFrame(() => {
        const caret = start + spaced.length;
        element.setSelectionRange(caret, caret);
        element.focus();
      });
    },
  });
  return (
    <div data-specimen="voice-textbox" className="flex max-w-[720px] flex-col gap-8">
      <textarea
        ref={box}
        data-voice-target=""
        className="min-h-[96px] rounded-md bg-fill-1 p-8 text-prose text-ink hairline"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onFocus={dictation.claim}
        aria-label="Dictated text"
      />
      <div className="flex items-center justify-end gap-8">
        {dictation.active ? (
          <RecorderStrip dictation={dictation} />
        ) : (
          <MicButton dictation={dictation} />
        )}
      </div>
    </div>
  );
}
