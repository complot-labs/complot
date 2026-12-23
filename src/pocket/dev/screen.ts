/**
 * An agent's browser that is not there, for the development page: one long page with a field, a
 * list and a link, drawn here and sent as the computer sends the real one. `?screen=none`: no page
 * is open · `?screen=taken`: the person at the computer has it · `?screen=asked`: the agent asked
 * for it · `?screen=long`: its site has a long name.
 */
import type {
  PocketField,
  PocketHolder,
  PocketKey,
  PocketPage,
  PocketScreen,
} from '../../shared/pocket';
import { RpcError } from '../../shared/rpc/errors';
import type { ScreenFrame } from '../connection';

const WIDTH = 1280;
const HEIGHT = 800;
const LONG = 2400;
const TEAMS = ['Sales', 'Support', 'Billing'] as const;
const NAME = { x: 80, y: 260, width: 560, height: 56 };
const TEAM = { x: 80, y: 380, width: 560, height: 56 };
const LINK = { x: 80, y: 500, width: 260, height: 44 };

type Told = (topic: 'pocket.screenChanged' | 'pocket.screenActed', payload: unknown) => void;
type Params = Record<string, unknown>;
type Box = typeof NAME;

const says = new URLSearchParams(location.search).get('screen');

export class StandScreen {
  readonly #tell: Told;
  readonly #canvas = document.createElement('canvas');
  #listener: ((frame: ScreenFrame) => void | Promise<void>) | null = null;
  #agentId: string | null = null;
  #width = 780;
  #holder: PocketHolder = says === 'taken' ? 'computer' : 'agent';
  #asked = says === 'asked';
  #name = '';
  #team = 0;
  #typing = false;
  #scroll = 0;
  #path: string[] = [
    says === 'long'
      ? 'https://accounts.example.com.sign-in.requests.help.example.net/new'
      : 'https://desk.example.com/requests/new',
  ];
  #at = 0;
  #busy = false;
  #again = false;

  constructor(tell: Told) {
    this.#tell = tell;
    setInterval(() => this.#work(), 2600);
  }

  onFrame(listener: (frame: ScreenFrame) => void | Promise<void>): () => void {
    this.#listener = listener;
    return () => {
      if (this.#listener === listener) this.#listener = null;
    };
  }

  readonly answers = {
    'pocket.screenLook': ({ agentId, width }: Params): PocketScreen | null => {
      this.#agentId = agentId as string | null;
      this.#width = width as number;
      this.#draw();
      return this.#agentId === null ? null : this.#screen();
    },
    'pocket.screenTake': (): PocketScreen => {
      if (this.#holder === 'computer') throw new RpcError('pocket.taken', 'Someone has the page');
      this.#holder = 'me';
      this.#asked = false;
      return this.#told();
    },
    'pocket.screenGive': (): PocketScreen => {
      this.#holder = 'agent';
      return this.#told();
    },
    'pocket.screenTap': ({ x, y }: Params): PocketField | null => {
      this.#mine();
      const inside = (box: Box): boolean => {
        const [left, top] = [x as number, (y as number) + this.#scroll];
        return (
          left >= box.x && left <= box.x + box.width && top >= box.y && top <= box.y + box.height
        );
      };
      this.#typing = inside(NAME);
      if (inside(LINK)) this.#go(['https://desk.example.com/requests']);
      this.#draw();
      if (inside(TEAM)) return { kind: 'list', options: TEAMS, chosen: this.#team };
      return this.#field();
    },
    'pocket.screenScroll': ({ dy }: Params): void => {
      this.#mine();
      this.#scroll = Math.max(0, Math.min(LONG - HEIGHT, this.#scroll + (dy as number)));
      this.#draw();
    },
    'pocket.screenType': ({ remove, text }: Params): void => {
      this.#mine();
      if (!this.#typing) return;
      this.#name = this.#name.slice(0, this.#name.length - (remove as number)) + (text as string);
      this.#draw();
    },
    'pocket.screenKey': ({ key }: Params): PocketField | null => {
      this.#mine();
      if ((key as PocketKey) === 'backspace') this.#name = this.#name.slice(0, -1);
      else this.#typing = false;
      this.#draw();
      return this.#field();
    },
    'pocket.screenChoose': ({ index }: Params): void => {
      this.#mine();
      this.#team = index as number;
      this.#draw();
    },
    'pocket.screenGo': ({ action }: Params): void => {
      this.#mine();
      if (action === 'back') this.#at = Math.max(0, this.#at - 1);
      if (action === 'forward') this.#at = Math.min(this.#path.length - 1, this.#at + 1);
      this.#told();
      this.#draw();
    },
    'pocket.screenOpen': ({ url }: Params): void => {
      this.#mine();
      if (!/^[^\s.]+\.[^\s]+$/.test(url as string)) {
        throw new RpcError('pocket.bad_address', 'That is not an address of the web');
      }
      this.#go([`https://${String(url).replace(/^https?:\/\//, '')}`]);
      this.#draw();
    },
  };

  #mine(): void {
    if (this.#holder !== 'me') throw new RpcError('pocket.not_held', 'The page is not yours now');
  }

  #field(): PocketField | null {
    return this.#typing
      ? { kind: 'text', keyboard: 'text', multiline: false, secret: false }
      : null;
  }

  #go(path: readonly string[]): void {
    this.#path = [...this.#path.slice(0, this.#at + 1), ...path];
    this.#at = this.#path.length - 1;
    this.#scroll = 0;
    this.#told();
  }

  #page(): PocketPage | null {
    if (says === 'none') return null;
    return {
      tabId: 'desk',
      url: this.#path[this.#at] ?? '',
      title: 'New request',
      loading: false,
      canGoBack: this.#at > 0,
      canGoForward: this.#at < this.#path.length - 1,
      failed: null,
      holder: this.#holder,
      request: this.#asked ? 'Sign in to the help desk, then give the page back' : null,
      signIn: says === 'asked',
      action: this.#holder === 'agent' && !this.#asked ? 'Type in “Your name”' : null,
    };
  }

  #screen(): PocketScreen {
    return { agentId: this.#agentId ?? '', page: this.#page() };
  }

  #told(): PocketScreen {
    const screen = this.#screen();
    this.#tell('pocket.screenChanged', screen);
    return screen;
  }

  /** The agent, while nobody has the page from it. */
  #work(): void {
    if (this.#agentId === null || this.#holder !== 'agent' || this.#asked || says === 'none')
      return;
    const box = Math.random() < 0.5 ? NAME : TEAM;
    this.#name = this.#name.length > 14 ? '' : `${this.#name}Ana `;
    this.#tell('pocket.screenActed', {
      tabId: 'desk',
      kind: 'click',
      x: box.x + box.width / 2,
      y: box.y + box.height / 2 - this.#scroll,
      label: 'Click “Your name”',
    });
    this.#draw();
  }

  #draw(): void {
    if (this.#busy) this.#again = true;
    else void this.#send();
  }

  async #send(): Promise<void> {
    const listener = this.#listener;
    if (listener === null || this.#agentId === null || says === 'none') return;
    this.#busy = true;
    const scale = Math.min(1, this.#width / WIDTH);
    this.#canvas.width = Math.round(WIDTH * scale);
    this.#canvas.height = Math.round(HEIGHT * scale);
    const c = this.#canvas.getContext('2d');
    if (c !== null) this.#paint(c, scale);
    const picture = await new Promise<Blob | null>((done) =>
      this.#canvas.toBlob(done, 'image/jpeg', 0.8),
    );
    if (picture !== null) await listener({ tabId: 'desk', width: WIDTH, height: HEIGHT, picture });
    await new Promise((done) => setTimeout(done, 160));
    this.#busy = false;
    if (this.#again) {
      this.#again = false;
      this.#draw();
    }
  }

  #paint(c: CanvasRenderingContext2D, scale: number): void {
    c.scale(scale, scale);
    c.fillStyle = 'white';
    c.fillRect(0, 0, WIDTH, HEIGHT);
    c.translate(0, -this.#scroll);
    c.fillStyle = 'black';
    c.font = '600 40px sans-serif';
    c.fillText('New request', 80, 130);
    c.font = '20px sans-serif';
    c.fillText('Your name', 80, 240);
    c.fillText('Team', 80, 360);
    c.strokeStyle = this.#typing ? 'royalblue' : 'gray';
    c.lineWidth = this.#typing ? 3 : 1;
    c.strokeRect(NAME.x, NAME.y, NAME.width, NAME.height);
    c.strokeStyle = 'gray';
    c.lineWidth = 1;
    c.strokeRect(TEAM.x, TEAM.y, TEAM.width, TEAM.height);
    c.fillText(`${this.#name}${this.#typing ? '|' : ''}`, 96, 295);
    c.fillText(TEAMS[this.#team] ?? '', 96, 415);
    c.fillStyle = 'royalblue';
    c.fillText('All the requests', LINK.x, LINK.y + 30);
    c.fillStyle = 'dimgray';
    for (let line = 0; line < 24; line++) c.fillText(`Request ${line + 1}`, 80, 640 + line * 70);
  }
}
