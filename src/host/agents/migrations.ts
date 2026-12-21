import type { Migration } from '../kernel/migrations';

/** The agents domain's tables. Append-only. */
export const agentsMigrations: readonly Migration[] = [
  {
    name: 'create-agents',
    up: `
      CREATE TABLE agents_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        color TEXT NOT NULL,
        face_seed TEXT NOT NULL,
        instructions TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        controls TEXT NOT NULL,
        browser_mode TEXT NOT NULL,
        tools TEXT NOT NULL,
        workspace TEXT NOT NULL,
        folders TEXT NOT NULL,
        main_thread_id TEXT,
        created_by TEXT,
        paused INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        sort INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;

      -- An explicit integer key: the full-text index refers to it, and it never moves.
      CREATE TABLE agents_memories (
        seq INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        agent_id TEXT NOT NULL REFERENCES agents_agents(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        kind TEXT NOT NULL,
        origin TEXT NOT NULL,
        thread_id TEXT,
        notice_item_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_used_at INTEGER
      ) STRICT;
      CREATE INDEX agents_memories_agent ON agents_memories(agent_id, created_at);
      CREATE VIRTUAL TABLE agents_memories_fts USING fts5(
        text,
        content = 'agents_memories',
        content_rowid = 'seq',
        tokenize = 'unicode61 remove_diacritics 2'
      );
      CREATE TRIGGER agents_memories_ai AFTER INSERT ON agents_memories BEGIN
        INSERT INTO agents_memories_fts(rowid, text) VALUES (new.seq, new.text);
      END;
      CREATE TRIGGER agents_memories_ad AFTER DELETE ON agents_memories BEGIN
        INSERT INTO agents_memories_fts(agents_memories_fts, rowid, text)
          VALUES ('delete', old.seq, old.text);
      END;
      CREATE TRIGGER agents_memories_au AFTER UPDATE OF text ON agents_memories BEGIN
        INSERT INTO agents_memories_fts(agents_memories_fts, rowid, text)
          VALUES ('delete', old.seq, old.text);
        INSERT INTO agents_memories_fts(rowid, text) VALUES (new.seq, new.text);
      END;

      CREATE TABLE agents_routines (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents_agents(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        instruction TEXT NOT NULL,
        schedule TEXT NOT NULL,
        time_zone TEXT NOT NULL,
        target TEXT NOT NULL,
        thread_id TEXT,
        active INTEGER NOT NULL,
        paused_reason TEXT,
        created_by TEXT NOT NULL,
        anchor INTEGER NOT NULL,
        next_run_at INTEGER,
        last_run_at INTEGER,
        last_outcome TEXT,
        failures INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX agents_routines_agent ON agents_routines(agent_id);

      CREATE TABLE agents_runs (
        id TEXT PRIMARY KEY,
        routine_id TEXT NOT NULL REFERENCES agents_routines(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        thread_id TEXT,
        turn_id TEXT,
        scheduled_for INTEGER NOT NULL,
        started_at INTEGER,
        ended_at INTEGER,
        outcome TEXT NOT NULL,
        catch_up INTEGER NOT NULL DEFAULT 0,
        missed_count INTEGER NOT NULL DEFAULT 0,
        error TEXT
      ) STRICT;
      CREATE INDEX agents_runs_routine ON agents_runs(routine_id, scheduled_for);

      CREATE TABLE agents_questions (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents_agents(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL,
        text TEXT NOT NULL,
        options TEXT NOT NULL,
        allow_text INTEGER NOT NULL,
        state TEXT NOT NULL,
        answer TEXT,
        notice_item_id TEXT,
        asked_at INTEGER NOT NULL,
        answered_at INTEGER
      ) STRICT;
      CREATE INDEX agents_questions_agent ON agents_questions(agent_id, state);

      CREATE TABLE agents_messages (
        id TEXT PRIMARY KEY,
        from_agent_id TEXT NOT NULL,
        to_agent_id TEXT NOT NULL,
        text TEXT NOT NULL,
        depth INTEGER NOT NULL,
        thread_id TEXT,
        sender_thread_id TEXT,
        state TEXT NOT NULL,
        reply TEXT,
        error TEXT,
        sent_at INTEGER NOT NULL,
        replied_at INTEGER
      ) STRICT;
      CREATE INDEX agents_messages_from ON agents_messages(from_agent_id, sent_at);
      CREATE INDEX agents_messages_to ON agents_messages(to_agent_id, sent_at);

      CREATE TABLE agents_apps (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT NOT NULL,
        secret TEXT,
        last_test TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE agents_app_grants (
        app_id TEXT NOT NULL REFERENCES agents_apps(id) ON DELETE CASCADE,
        target TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (app_id, target)
      ) STRICT;

      CREATE TABLE agents_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    // The chief of staff: at most one agent leads the others.
    name: 'primary-agent',
    up: `
      ALTER TABLE agents_agents ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0;
      CREATE UNIQUE INDEX agents_agents_one_primary ON agents_agents(is_primary) WHERE is_primary = 1;
    `,
  },
  {
    // Tasks the chief hands to specialists, and what agents offer the person.
    name: 'delegations-and-proposals',
    up: `
      CREATE TABLE agents_delegations (
        id TEXT PRIMARY KEY,
        from_agent_id TEXT NOT NULL,
        to_agent_id TEXT NOT NULL,
        task TEXT NOT NULL,
        task_key TEXT NOT NULL,
        depth INTEGER NOT NULL,
        state TEXT NOT NULL,
        from_thread_id TEXT,
        from_item_id TEXT,
        to_thread_id TEXT,
        to_item_id TEXT,
        to_turn_id TEXT,
        reply TEXT,
        error TEXT,
        resets_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        ended_at INTEGER
      ) STRICT;
      CREATE INDEX agents_delegations_to ON agents_delegations(to_agent_id, state);
      CREATE INDEX agents_delegations_from ON agents_delegations(from_agent_id, created_at);

      CREATE TABLE agents_proposals (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        body TEXT NOT NULL,
        state TEXT NOT NULL,
        thread_id TEXT,
        item_id TEXT,
        created TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        answered_at INTEGER,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX agents_proposals_agent ON agents_proposals(agent_id, created_at);
      CREATE INDEX agents_proposals_open ON agents_proposals(state, expires_at);
    `,
  },
  {
    // The chief's daily briefing: which routine it is, runs that found nothing, each briefing made.
    name: 'briefings',
    up: `
      ALTER TABLE agents_routines ADD COLUMN briefing INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agents_runs ADD COLUMN nothing_new INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE agents_briefings (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        routine_id TEXT,
        run_id TEXT,
        thread_id TEXT,
        turn_id TEXT,
        item_id TEXT,
        since INTEGER NOT NULL,
        until INTEGER NOT NULL,
        state TEXT NOT NULL,
        needs_you TEXT NOT NULL,
        error TEXT,
        created_at INTEGER NOT NULL,
        ended_at INTEGER
      ) STRICT;
      CREATE INDEX agents_briefings_made ON agents_briefings(created_at);
    `,
  },
  {
    // What the engine told the person in the chief's conversation, and the causes already handled.
    name: 'check-ins',
    up: `
      CREATE TABLE agents_checkins (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        facts TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX agents_checkins_made ON agents_checkins(created_at);
      CREATE TABLE agents_checkin_causes (
        key TEXT PRIMARY KEY,
        checkin_id TEXT,
        at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    // Rooms: several agents at once, each answering in its own conversation for the room.
    name: 'rooms',
    up: `
      CREATE TABLE agents_rooms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        members TEXT NOT NULL,
        host_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE agents_room_messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        kind TEXT NOT NULL,
        agent_id TEXT,
        name TEXT,
        text TEXT NOT NULL,
        mentions TEXT NOT NULL,
        reply_to TEXT,
        thread_id TEXT,
        item_id TEXT,
        turn_id TEXT,
        code TEXT,
        depth INTEGER NOT NULL,
        at INTEGER NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX agents_room_messages_seq ON agents_room_messages(room_id, seq);
      CREATE INDEX agents_room_messages_agent ON agents_room_messages(agent_id, at);
      CREATE TABLE agents_room_threads (
        room_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        PRIMARY KEY (room_id, agent_id)
      ) STRICT;
      CREATE INDEX agents_room_threads_thread ON agents_room_threads(thread_id);
    `,
  },
  {
    // Why a task was not taken or did not finish, as a code beside the sentence for the
    // assigning agent; the specialist's name as it was; the tool's own words for a failure.
    // Older rows get their code from the sentences the engine wrote then.
    name: 'delegation-reasons',
    up: `
      ALTER TABLE agents_delegations ADD COLUMN to_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE agents_delegations ADD COLUMN reason TEXT;
      ALTER TABLE agents_delegations ADD COLUMN tool_error TEXT;
      UPDATE agents_delegations SET to_name = COALESCE(
        (SELECT name FROM agents_agents WHERE agents_agents.id = agents_delegations.to_agent_id),
        to_agent_id);
      UPDATE agents_delegations SET reason = 'paused'
        WHERE state = 'refused' AND error LIKE '% is paused.';
      UPDATE agents_delegations SET reason = 'limited'
        WHERE state = 'refused' AND error LIKE '% is at its plan limit%';
      UPDATE agents_delegations SET reason = 'stopped'
        WHERE state = 'failed' AND error = 'The turn was stopped before it finished';
      UPDATE agents_delegations SET reason = 'cancelled'
        WHERE state = 'failed' AND error = 'The task was taken off the queue before it started';
      UPDATE agents_delegations SET reason = 'appStopped'
        WHERE state = 'failed' AND error = 'Complot stopped before the answer came';
      UPDATE agents_delegations SET reason = 'failed'
        WHERE state = 'failed' AND reason IS NULL;
      UPDATE agents_delegations SET tool_error = error
        WHERE reason = 'failed' AND error IS NOT NULL AND error != 'The turn failed';

      ALTER TABLE agents_room_messages ADD COLUMN resets_at INTEGER;
    `,
  },
  {
    // Apps a person signs in to keep where their sign-in stands. Every agent now has
    // every connected app unless the person turned it off for that agent: an app that
    // reached only the agents it was granted to before is turned off for every other
    // agent, so nobody gains an app they did not have. Code threads keep their grants.
    name: 'app-accounts',
    up: `
      ALTER TABLE agents_apps ADD COLUMN sign_in TEXT;
      CREATE TABLE agents_app_off (
        app_id TEXT NOT NULL REFERENCES agents_apps(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (app_id, agent_id)
      ) STRICT;
      INSERT INTO agents_app_off (app_id, agent_id, created_at)
        SELECT a.id, g.id, a.updated_at FROM agents_apps a CROSS JOIN agents_agents g
        WHERE NOT EXISTS (
          SELECT 1 FROM agents_app_grants x WHERE x.app_id = a.id AND x.target = 'agent:' || g.id
        );
      DELETE FROM agents_app_grants WHERE target LIKE 'agent:%';
    `,
  },
  {
    // Watches: an agent watching a connected app, and the log of its looks.
    // `seen`: the ids already told (JSON), NULL until the first look.
    name: 'watches',
    up: `
      CREATE TABLE agents_watches (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        app_id TEXT NOT NULL,
        instruction TEXT NOT NULL,
        every_minutes INTEGER NOT NULL,
        quiet_from TEXT,
        quiet_to TEXT,
        per_hour INTEGER NOT NULL,
        acts_freely INTEGER NOT NULL,
        active INTEGER NOT NULL,
        seen TEXT,
        last_look_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX agents_watches_agent ON agents_watches(agent_id);
      CREATE TABLE agents_watch_looks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watch_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        until INTEGER NOT NULL,
        looks INTEGER NOT NULL,
        found INTEGER NOT NULL,
        outcome TEXT NOT NULL,
        reason TEXT,
        detail TEXT,
        thread_id TEXT
      ) STRICT;
      CREATE INDEX agents_watch_looks_watch ON agents_watch_looks(watch_id, id);
    `,
  },
  {
    // Asks that wait for the person: an approval (open a site, place an order) is kept like a
    // question, so it outlives the call that asked and is answered once (`kind`, `ask_key`:
    // what joins a second ask for the same thing, `request`: the card as shown, `note`: what
    // the person wrote with a denial). An agent's spending rule. What held a routine's fire back.
    name: 'asks-spending-holds',
    up: `
      ALTER TABLE agents_questions ADD COLUMN kind TEXT NOT NULL DEFAULT 'question';
      ALTER TABLE agents_questions ADD COLUMN ask_key TEXT;
      ALTER TABLE agents_questions ADD COLUMN request TEXT;
      ALTER TABLE agents_questions ADD COLUMN note TEXT;
      CREATE INDEX agents_questions_key ON agents_questions(agent_id, ask_key, state);
      ALTER TABLE agents_agents ADD COLUMN spending TEXT NOT NULL DEFAULT 'ask';
      ALTER TABLE agents_runs ADD COLUMN held_reason TEXT;
      ALTER TABLE agents_runs ADD COLUMN held_since INTEGER;
    `,
  },
  {
    // An app added from now on reaches only the agents it is switched on for (`chosen`, the
    // switches in `agents_app_on`): many apps would otherwise put every tool of every app in
    // front of every agent. An app added before keeps reaching every agent but the ones it was
    // turned off for, as it did.
    name: 'app-agents-chosen',
    up: `
      ALTER TABLE agents_apps ADD COLUMN chosen INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE agents_app_on (
        app_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (app_id, agent_id)
      ) STRICT;
      CREATE INDEX agents_app_on_agent ON agents_app_on(agent_id);
    `,
  },
  {
    // A routine knows why it exists and when it ends. `life` is JSON (`routine-life.ts`), NULL
    // for the routines made before: they keep running as they were, and their agent records a
    // reason and a life on its next run. `ends_at`: the instant an `until` life ends. Ended
    // routines are kept (`ended_*`). `quiet_*` count runs and time with nothing to tell, for
    // the one question "keep it?" (`asked_at`, and the notice it left). A run with `news` told
    // or asked the person something. The chief's briefing is plainly for always, and a
    // one-time routine lives until its time.
    name: 'routine-lives',
    up: (db) => {
      db.exec(`
        ALTER TABLE agents_routines ADD COLUMN reason TEXT;
        ALTER TABLE agents_routines ADD COLUMN life TEXT;
        ALTER TABLE agents_routines ADD COLUMN ends_at INTEGER;
        ALTER TABLE agents_routines ADD COLUMN ended_at INTEGER;
        ALTER TABLE agents_routines ADD COLUMN ended_by TEXT;
        ALTER TABLE agents_routines ADD COLUMN ended_reason TEXT;
        ALTER TABLE agents_routines ADD COLUMN quiet_since INTEGER;
        ALTER TABLE agents_routines ADD COLUMN quiet_runs INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE agents_routines ADD COLUMN asked_at INTEGER;
        ALTER TABLE agents_routines ADD COLUMN asked_notice TEXT;
        ALTER TABLE agents_runs ADD COLUMN news INTEGER NOT NULL DEFAULT 0;
        UPDATE agents_routines SET life = '{"kind":"always"}' WHERE briefing = 1;
      `);
      const rows = db
        .prepare(
          "SELECT id, schedule FROM agents_routines WHERE life IS NULL AND schedule LIKE '%once%'",
        )
        .all() as { id: string; schedule: string }[];
      const set = db.prepare('UPDATE agents_routines SET life = ? WHERE id = ?');
      for (const row of rows) {
        try {
          const schedule = JSON.parse(row.schedule) as { kind?: unknown; at?: unknown };
          if (schedule.kind === 'once' && typeof schedule.at === 'string') {
            set.run(JSON.stringify({ kind: 'until', at: schedule.at }), row.id);
          }
        } catch {
          // A schedule that does not read stays as it was: its agent decides on the next run.
        }
      }
    },
  },
  {
    // The chief of staff runs its team: a follow-up names the task it continues (`parent_id`),
    // and a plain question the chief answered for the person keeps who answered it.
    name: 'chief-follow-ups',
    up: `
      ALTER TABLE agents_delegations ADD COLUMN parent_id TEXT;
      CREATE INDEX agents_delegations_parent ON agents_delegations(parent_id);
      ALTER TABLE agents_questions ADD COLUMN answered_by TEXT;
    `,
  },
  {
    // A watch follows more than mail: a page in the agent's browser, an address, an app's tool.
    // `target`, `test`, `life`, `ended`, `stopped`: JSON. `reading`: what the last look read;
    // `baseline`: what the agent was last told (JSON, NULL until the first look). `armed`: a level
    // test may fire; `pending`: it fired and waits to be told. `said_at`: the ceiling was said.
    // A page or an address has no app: `app_id` is ''. Looks keep what held a change back.
    name: 'watch-kinds',
    up: `
      ALTER TABLE agents_watches ADD COLUMN kind TEXT NOT NULL DEFAULT 'app';
      ALTER TABLE agents_watches ADD COLUMN name TEXT;
      UPDATE agents_watches SET name = (SELECT a.name FROM agents_apps a WHERE a.id = agents_watches.app_id);
      ALTER TABLE agents_watches ADD COLUMN target TEXT;
      ALTER TABLE agents_watches ADD COLUMN test TEXT;
      ALTER TABLE agents_watches ADD COLUMN every_seconds INTEGER NOT NULL DEFAULT 60;
      UPDATE agents_watches SET every_seconds = every_minutes * 60;
      ALTER TABLE agents_watches ADD COLUMN reason TEXT;
      ALTER TABLE agents_watches ADD COLUMN life TEXT;
      ALTER TABLE agents_watches ADD COLUMN ended TEXT;
      ALTER TABLE agents_watches ADD COLUMN stopped TEXT;
      ALTER TABLE agents_watches ADD COLUMN reading TEXT;
      ALTER TABLE agents_watches ADD COLUMN baseline TEXT;
      ALTER TABLE agents_watches ADD COLUMN armed INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE agents_watches ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agents_watches ADD COLUMN changed_at INTEGER;
      ALTER TABLE agents_watches ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agents_watches ADD COLUMN said_at INTEGER;
      ALTER TABLE agents_watch_looks ADD COLUMN held TEXT;
    `,
  },
  {
    // A watch until something happens that saw no change for days asks the person once whether
    // to keep it (`asked`: JSON, when and which notice asked).
    name: 'watch-asked',
    up: `
      ALTER TABLE agents_watches ADD COLUMN asked TEXT;
    `,
  },
  {
    // The chief of staff speaks first. A greeting: the facts it was written from (JSON), the
    // local day it belongs to (days turn at 04:00) and how it went. `agents_presence_marks`:
    // what was already greeted, what the person put off (until `until`) and which of the
    // chief's abilities were shown. A reply prepared for a mail waits for the person's press
    // (`agents_drafts`); `reply` is the app's input for its send tool besides To, Subject and
    // the text (JSON). The small cards under a greeting (`agents_nudges`).
    name: 'chief-speaks-first',
    up: `
      CREATE TABLE agents_greetings (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        thread_id TEXT,
        turn_id TEXT,
        kind TEXT NOT NULL,
        day TEXT NOT NULL,
        away_ms INTEGER,
        facts TEXT NOT NULL,
        older INTEGER NOT NULL DEFAULT 0,
        mood TEXT NOT NULL,
        state TEXT NOT NULL,
        error TEXT,
        said TEXT,
        created_at INTEGER NOT NULL,
        ended_at INTEGER
      ) STRICT;
      CREATE INDEX agents_greetings_day ON agents_greetings(day);
      CREATE INDEX agents_greetings_turn ON agents_greetings(turn_id);
      CREATE TABLE agents_presence_marks (
        key TEXT PRIMARY KEY,
        at INTEGER NOT NULL,
        until INTEGER
      ) STRICT;
      CREATE TABLE agents_drafts (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        item_id TEXT,
        app_id TEXT NOT NULL,
        app TEXT NOT NULL,
        tool TEXT NOT NULL,
        to_addr TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        about TEXT,
        reply TEXT,
        source_item_id TEXT,
        state TEXT NOT NULL,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        sent_at INTEGER
      ) STRICT;
      CREATE INDEX agents_drafts_agent ON agents_drafts(agent_id, created_at);
      CREATE TABLE agents_nudges (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        thread_id TEXT,
        item_id TEXT,
        greeting_id TEXT,
        subject TEXT NOT NULL,
        project TEXT,
        tip TEXT,
        offer TEXT,
        state TEXT NOT NULL,
        error TEXT,
        created_at INTEGER NOT NULL,
        answered_at INTEGER
      ) STRICT;
      CREATE INDEX agents_nudges_subject ON agents_nudges(kind, subject, created_at);
    `,
  },
  {
    // A prepared reply says where a fact it states comes from: the person's answer
    // (`source_kind` 'answer', `source` the agent that answered for them, null for the person),
    // or something the agent read ('read', `source` its words for it). Null: it states none.
    name: 'drafts-say-their-source',
    up: `
      ALTER TABLE agents_drafts ADD COLUMN source_kind TEXT;
      ALTER TABLE agents_drafts ADD COLUMN source TEXT;
    `,
  },
  {
    // What the person attached to a message in a room (JSON, the `Attachment`s; NULL: nothing):
    // the room draws the pictures, and each member the message goes to gets them its tool's way.
    name: 'room-attachments',
    up: `
      ALTER TABLE agents_room_messages ADD COLUMN attachments TEXT;
    `,
  },
  {
    // What an agent was left to do is not lost when its tool cannot take a turn. A routine's run
    // that waits for its tool (`waits`: JSON, what for, until when, since when and how many times
    // passed meanwhile), and what a watch saw and its agent has not been told (`untold`: JSON,
    // kept until a turn that told it completed). NULL: nothing waits.
    name: 'kept-until-told',
    up: `
      ALTER TABLE agents_routines ADD COLUMN waits TEXT;
      ALTER TABLE agents_watches ADD COLUMN untold TEXT;
    `,
  },
  {
    // The chief of staff's template now has the browser and the apps on, and the agents it makes
    // take its tools. A chief whose tools are still exactly what the template gave gets them;
    // one the person changed, and every other agent, stays as it is.
    name: 'chief-browser-and-apps',
    up: (db) => {
      const rows = db.prepare('SELECT id, tools FROM agents_agents WHERE is_primary = 1').all() as {
        id: string;
        tools: string;
      }[];
      const template = { browser: false, memory: true, routines: true, agents: true, apps: false };
      const set = db.prepare('UPDATE agents_agents SET tools = ? WHERE id = ?');
      for (const row of rows) {
        let tools: Record<string, unknown>;
        try {
          tools = JSON.parse(row.tools) as Record<string, unknown>;
        } catch {
          continue;
        }
        const same =
          Object.keys(tools).length === Object.keys(template).length &&
          Object.entries(template).every(([tool, on]) => tools[tool] === on);
        if (same) set.run(JSON.stringify({ ...template, browser: true, apps: true }), row.id);
      }
    },
  },
  {
    // A run of a routine that starts anew each time made its own conversation (`fresh`): it is
    // the routine's, not the agent's, and goes with the run.
    name: 'runs-with-their-own-conversation',
    up: `
      ALTER TABLE agents_runs ADD COLUMN fresh INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX agents_runs_fresh ON agents_runs(thread_id) WHERE fresh = 1;
    `,
  },
  {
    // Whether an agent's sessions carry the person's own setup of the coding tool. Off for all,
    // the ones that exist too: it travelled in front of every turn they took.
    name: 'agents-without-the-persons-setup',
    up: `
      ALTER TABLE agents_agents ADD COLUMN person_setup INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    // A task of one of the chief's plans (`host/goals`): the plan follows it, not the chief.
    name: 'delegations-of-plans',
    up: `
      ALTER TABLE agents_delegations ADD COLUMN plan INTEGER NOT NULL DEFAULT 0;
    `,
  },
];
