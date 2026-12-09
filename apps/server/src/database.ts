import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

// esbuild/tsup 8 currently rewrites an ESM `node:sqlite` import to the nonexistent
// `sqlite` package. Loading the built-in through createRequire keeps production
// bundles executable while preserving the native Node.js implementation.
const runtimeRequire = createRequire(import.meta.url);
const { DatabaseSync: NodeDatabaseSync } = runtimeRequire('node:sqlite') as typeof import('node:sqlite');

const migrations = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS guest_sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        created_at_ms INTEGER NOT NULL,
        last_seen_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        game_id TEXT NOT NULL CHECK (game_id IN ('gomoku', 'quoridor', 'twenty-four')),
        status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'paused', 'finished')),
        version INTEGER NOT NULL DEFAULT 0,
        round_no INTEGER NOT NULL DEFAULT 0,
        state_schema_version INTEGER NOT NULL DEFAULT 1,
        state_json TEXT,
        pause_reason TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('disconnect', 'restart')),
        paused_remaining_ms INTEGER,
        restart_deadline_ms INTEGER,
        next_round_at_ms INTEGER,
        finish_reason TEXT,
        created_at_ms INTEGER NOT NULL,
        last_activity_ms INTEGER NOT NULL,
        cleanup_at_ms INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1)),
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE RESTRICT,
        nickname TEXT NOT NULL,
        nickname_key TEXT NOT NULL,
        ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
        rematch_ready INTEGER NOT NULL DEFAULT 0 CHECK (rematch_ready IN (0, 1)),
        joined_at_ms INTEGER NOT NULL,
        disconnected_at_ms INTEGER,
        disconnect_deadline_ms INTEGER,
        disconnect_order INTEGER,
        restart_rejoined_at_ms INTEGER,
        PRIMARY KEY (room_id, seat),
        UNIQUE (room_id, session_id),
        UNIQUE (room_id, nickname_key)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS processed_actions (
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE CASCADE,
        action_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        request_hash TEXT NOT NULL,
        expected_version INTEGER NOT NULL,
        outcome_json TEXT NOT NULL,
        resulting_version INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (session_id, action_id)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON guest_sessions(expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_rooms_cleanup ON rooms(status, cleanup_at_ms);
      CREATE INDEX IF NOT EXISTS idx_members_session ON room_members(session_id);
      CREATE INDEX IF NOT EXISTS idx_members_disconnect ON room_members(disconnect_deadline_ms);
      CREATE INDEX IF NOT EXISTS idx_actions_room ON processed_actions(room_id);
    `,
  },
  {
    version: 2,
    name: 'server_runtime_heartbeat',
    sql: `
      CREATE TABLE IF NOT EXISTS server_runtime (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        heartbeat_at_ms INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 3,
    name: 'room_messages',
    sql: `
      CREATE TABLE IF NOT EXISTS room_messages (
        sequence INTEGER PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_session_id TEXT NOT NULL,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1)),
        nickname TEXT NOT NULL,
        content TEXT NOT NULL,
        sent_at_ms INTEGER NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_room_messages_room_sequence
        ON room_messages(room_id, sequence);
    `,
  },
  {
    version: 4,
    name: 'splendor_multiplayer_rooms',
    sql: `
      CREATE TABLE rooms_v4_backup AS SELECT *, 0 AS host_seat FROM rooms;
      CREATE TABLE members_v4_backup AS SELECT * FROM room_members;
      CREATE TABLE actions_v4_backup AS SELECT * FROM processed_actions;
      CREATE TABLE messages_v4_backup AS SELECT * FROM room_messages;

      DROP TABLE room_messages;
      DROP TABLE processed_actions;
      DROP TABLE room_members;
      DROP TABLE rooms;

      CREATE TABLE rooms (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        game_id TEXT NOT NULL CHECK (game_id IN ('gomoku', 'quoridor', 'twenty-four', 'splendor')),
        status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'paused', 'finished')),
        version INTEGER NOT NULL DEFAULT 0,
        round_no INTEGER NOT NULL DEFAULT 0,
        state_schema_version INTEGER NOT NULL DEFAULT 1,
        state_json TEXT,
        pause_reason TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('disconnect', 'restart')),
        paused_remaining_ms INTEGER,
        restart_deadline_ms INTEGER,
        next_round_at_ms INTEGER,
        finish_reason TEXT,
        host_seat INTEGER NOT NULL DEFAULT 0 CHECK (host_seat IN (0, 1, 2, 3)),
        created_at_ms INTEGER NOT NULL,
        last_activity_ms INTEGER NOT NULL,
        cleanup_at_ms INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1, 2, 3)),
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE RESTRICT,
        nickname TEXT NOT NULL,
        nickname_key TEXT NOT NULL,
        ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
        rematch_ready INTEGER NOT NULL DEFAULT 0 CHECK (rematch_ready IN (0, 1)),
        joined_at_ms INTEGER NOT NULL,
        disconnected_at_ms INTEGER,
        disconnect_deadline_ms INTEGER,
        disconnect_order INTEGER,
        restart_rejoined_at_ms INTEGER,
        PRIMARY KEY (room_id, seat), UNIQUE (room_id, session_id), UNIQUE (room_id, nickname_key)
      ) STRICT;
      CREATE TABLE processed_actions (
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE CASCADE,
        action_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        request_hash TEXT NOT NULL,
        expected_version INTEGER NOT NULL,
        outcome_json TEXT NOT NULL,
        resulting_version INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (session_id, action_id)
      ) STRICT;
      CREATE TABLE room_messages (
        sequence INTEGER PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_session_id TEXT NOT NULL,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1, 2, 3)),
        nickname TEXT NOT NULL,
        content TEXT NOT NULL,
        sent_at_ms INTEGER NOT NULL
      ) STRICT;

      INSERT INTO rooms SELECT id, code, game_id, status, version, round_no, state_schema_version, state_json,
        pause_reason, paused_remaining_ms, restart_deadline_ms, next_round_at_ms, finish_reason, host_seat,
        created_at_ms, last_activity_ms, cleanup_at_ms FROM rooms_v4_backup;
      INSERT INTO room_members SELECT * FROM members_v4_backup;
      INSERT INTO processed_actions SELECT * FROM actions_v4_backup;
      INSERT INTO room_messages SELECT * FROM messages_v4_backup;

      CREATE INDEX idx_rooms_cleanup ON rooms(status, cleanup_at_ms);
      CREATE INDEX idx_members_session ON room_members(session_id);
      CREATE INDEX idx_members_disconnect ON room_members(disconnect_deadline_ms);
      CREATE INDEX idx_actions_room ON processed_actions(room_id);
      CREATE INDEX idx_room_messages_room_sequence ON room_messages(room_id, sequence);
      DROP TABLE rooms_v4_backup;
      DROP TABLE members_v4_backup;
      DROP TABLE actions_v4_backup;
      DROP TABLE messages_v4_backup;
    `,
  },
  {
    version: 5,
    name: 'texas_holdem_rooms',
    sql: `
      CREATE TABLE rooms_v5_backup AS SELECT * FROM rooms;
      CREATE TABLE members_v5_backup AS SELECT * FROM room_members;
      CREATE TABLE actions_v5_backup AS SELECT * FROM processed_actions;
      CREATE TABLE messages_v5_backup AS SELECT * FROM room_messages;

      DROP TABLE room_messages;
      DROP TABLE processed_actions;
      DROP TABLE room_members;
      DROP TABLE rooms;

      CREATE TABLE rooms (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        game_id TEXT NOT NULL CHECK (game_id IN ('gomoku', 'quoridor', 'twenty-four', 'splendor', 'texas-holdem')),
        status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'paused', 'finished')),
        version INTEGER NOT NULL DEFAULT 0,
        round_no INTEGER NOT NULL DEFAULT 0,
        state_schema_version INTEGER NOT NULL DEFAULT 1,
        state_json TEXT,
        pause_reason TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('disconnect', 'restart')),
        paused_remaining_ms INTEGER,
        restart_deadline_ms INTEGER,
        next_round_at_ms INTEGER,
        finish_reason TEXT,
        host_seat INTEGER NOT NULL DEFAULT 0 CHECK (host_seat IN (0, 1, 2, 3)),
        created_at_ms INTEGER NOT NULL,
        last_activity_ms INTEGER NOT NULL,
        cleanup_at_ms INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1, 2, 3)),
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE RESTRICT,
        nickname TEXT NOT NULL,
        nickname_key TEXT NOT NULL,
        ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
        rematch_ready INTEGER NOT NULL DEFAULT 0 CHECK (rematch_ready IN (0, 1)),
        joined_at_ms INTEGER NOT NULL,
        disconnected_at_ms INTEGER,
        disconnect_deadline_ms INTEGER,
        disconnect_order INTEGER,
        restart_rejoined_at_ms INTEGER,
        PRIMARY KEY (room_id, seat), UNIQUE (room_id, session_id), UNIQUE (room_id, nickname_key)
      ) STRICT;
      CREATE TABLE processed_actions (
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE CASCADE,
        action_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        request_hash TEXT NOT NULL,
        expected_version INTEGER NOT NULL,
        outcome_json TEXT NOT NULL,
        resulting_version INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (session_id, action_id)
      ) STRICT;
      CREATE TABLE room_messages (
        sequence INTEGER PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_session_id TEXT NOT NULL,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1, 2, 3)),
        nickname TEXT NOT NULL,
        content TEXT NOT NULL,
        sent_at_ms INTEGER NOT NULL
      ) STRICT;

      INSERT INTO rooms SELECT * FROM rooms_v5_backup;
      INSERT INTO room_members SELECT * FROM members_v5_backup;
      INSERT INTO processed_actions SELECT * FROM actions_v5_backup;
      INSERT INTO room_messages SELECT * FROM messages_v5_backup;

      CREATE INDEX idx_rooms_cleanup ON rooms(status, cleanup_at_ms);
      CREATE INDEX idx_members_session ON room_members(session_id);
      CREATE INDEX idx_members_disconnect ON room_members(disconnect_deadline_ms);
      CREATE INDEX idx_actions_room ON processed_actions(room_id);
      CREATE INDEX idx_room_messages_room_sequence ON room_messages(room_id, sequence);
      DROP TABLE rooms_v5_backup;
      DROP TABLE members_v5_backup;
      DROP TABLE actions_v5_backup;
      DROP TABLE messages_v5_backup;
    `,
  },
  {
    version: 6,
    name: 'new_board_game_rooms',
    sql: `
      CREATE TABLE rooms_v6_backup AS SELECT * FROM rooms;
      CREATE TABLE members_v6_backup AS SELECT * FROM room_members;
      CREATE TABLE actions_v6_backup AS SELECT * FROM processed_actions;
      CREATE TABLE messages_v6_backup AS SELECT * FROM room_messages;

      DROP TABLE room_messages;
      DROP TABLE processed_actions;
      DROP TABLE room_members;
      DROP TABLE rooms;

      CREATE TABLE rooms (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        game_id TEXT NOT NULL CHECK (game_id IN ('gomoku', 'quoridor', 'twenty-four', 'splendor', 'texas-holdem', 'connect-four', 'reversi', 'dots-and-boxes')),
        status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'paused', 'finished')),
        version INTEGER NOT NULL DEFAULT 0,
        round_no INTEGER NOT NULL DEFAULT 0,
        state_schema_version INTEGER NOT NULL DEFAULT 1,
        state_json TEXT,
        pause_reason TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('disconnect', 'restart')),
        paused_remaining_ms INTEGER,
        restart_deadline_ms INTEGER,
        next_round_at_ms INTEGER,
        finish_reason TEXT,
        host_seat INTEGER NOT NULL DEFAULT 0 CHECK (host_seat IN (0, 1, 2, 3)),
        created_at_ms INTEGER NOT NULL,
        last_activity_ms INTEGER NOT NULL,
        cleanup_at_ms INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1, 2, 3)),
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE RESTRICT,
        nickname TEXT NOT NULL,
        nickname_key TEXT NOT NULL,
        ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
        rematch_ready INTEGER NOT NULL DEFAULT 0 CHECK (rematch_ready IN (0, 1)),
        joined_at_ms INTEGER NOT NULL,
        disconnected_at_ms INTEGER,
        disconnect_deadline_ms INTEGER,
        disconnect_order INTEGER,
        restart_rejoined_at_ms INTEGER,
        PRIMARY KEY (room_id, seat), UNIQUE (room_id, session_id), UNIQUE (room_id, nickname_key)
      ) STRICT;
      CREATE TABLE processed_actions (
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE CASCADE,
        action_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        request_hash TEXT NOT NULL,
        expected_version INTEGER NOT NULL,
        outcome_json TEXT NOT NULL,
        resulting_version INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (session_id, action_id)
      ) STRICT;
      CREATE TABLE room_messages (
        sequence INTEGER PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_session_id TEXT NOT NULL,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1, 2, 3)),
        nickname TEXT NOT NULL,
        content TEXT NOT NULL,
        sent_at_ms INTEGER NOT NULL
      ) STRICT;

      INSERT INTO rooms SELECT * FROM rooms_v6_backup;
      INSERT INTO room_members SELECT * FROM members_v6_backup;
      INSERT INTO processed_actions SELECT * FROM actions_v6_backup;
      INSERT INTO room_messages SELECT * FROM messages_v6_backup;

      CREATE INDEX idx_rooms_cleanup ON rooms(status, cleanup_at_ms);
      CREATE INDEX idx_members_session ON room_members(session_id);
      CREATE INDEX idx_members_disconnect ON room_members(disconnect_deadline_ms);
      CREATE INDEX idx_actions_room ON processed_actions(room_id);
      CREATE INDEX idx_room_messages_room_sequence ON room_messages(room_id, sequence);
      DROP TABLE rooms_v6_backup;
      DROP TABLE members_v6_backup;
      DROP TABLE actions_v6_backup;
      DROP TABLE messages_v6_backup;
    `,
  },
  {
    version: 7,
    name: 'room_voice_messages',
    sql: `
      CREATE TABLE room_voice_messages (
        message_id TEXT PRIMARY KEY NOT NULL REFERENCES room_messages(message_id) ON DELETE CASCADE,
        mime_type TEXT NOT NULL CHECK (mime_type IN ('audio/webm', 'audio/ogg', 'audio/mp4')),
        duration_ms INTEGER NOT NULL CHECK (duration_ms BETWEEN 1 AND 60000),
        data BLOB NOT NULL CHECK (length(data) BETWEEN 1 AND 1048576)
      ) STRICT;
    `,
  },
  {
    version: 8,
    name: 'texas_holdem_bot_seats',
    sql: `
      ALTER TABLE rooms ADD COLUMN poker_advice_enabled INTEGER NOT NULL DEFAULT 0 CHECK (poker_advice_enabled IN (0, 1));
      CREATE TABLE poker_bot_seats (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 3),
        level TEXT NOT NULL CHECK (level IN ('easy', 'normal', 'hard')),
        PRIMARY KEY (room_id, seat)
      ) STRICT;
    `,
  },
  {
    version: 9,
    name: 'texas_holdem_eight_seats',
    sql: `
      CREATE TEMP TABLE rooms_v9 AS SELECT * FROM rooms;
      CREATE TEMP TABLE room_members_v9 AS SELECT * FROM room_members;
      CREATE TEMP TABLE processed_actions_v9 AS SELECT * FROM processed_actions;
      CREATE TEMP TABLE room_messages_v9 AS SELECT * FROM room_messages;
      CREATE TEMP TABLE room_voice_messages_v9 AS SELECT * FROM room_voice_messages;
      CREATE TEMP TABLE poker_bot_seats_v9 AS SELECT * FROM poker_bot_seats;

      DROP TABLE poker_bot_seats;
      DROP TABLE room_voice_messages;
      DROP TABLE room_messages;
      DROP TABLE processed_actions;
      DROP TABLE room_members;
      DROP TABLE rooms;

      CREATE TABLE rooms (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        game_id TEXT NOT NULL CHECK (game_id IN ('gomoku', 'quoridor', 'twenty-four', 'splendor', 'texas-holdem', 'connect-four', 'reversi', 'dots-and-boxes')),
        status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'paused', 'finished')),
        version INTEGER NOT NULL DEFAULT 0,
        round_no INTEGER NOT NULL DEFAULT 0,
        state_schema_version INTEGER NOT NULL DEFAULT 1,
        state_json TEXT,
        pause_reason TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('disconnect', 'restart')),
        paused_remaining_ms INTEGER,
        restart_deadline_ms INTEGER,
        next_round_at_ms INTEGER,
        finish_reason TEXT,
        host_seat INTEGER NOT NULL DEFAULT 0 CHECK (host_seat BETWEEN 0 AND (CASE WHEN game_id='texas-holdem' THEN 7 ELSE 3 END)),
        created_at_ms INTEGER NOT NULL,
        last_activity_ms INTEGER NOT NULL,
        cleanup_at_ms INTEGER NOT NULL,
        poker_advice_enabled INTEGER NOT NULL DEFAULT 0 CHECK (poker_advice_enabled IN (0, 1))
      ) STRICT;
      CREATE TABLE room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 7),
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE RESTRICT,
        nickname TEXT NOT NULL,
        nickname_key TEXT NOT NULL,
        ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
        rematch_ready INTEGER NOT NULL DEFAULT 0 CHECK (rematch_ready IN (0, 1)),
        joined_at_ms INTEGER NOT NULL,
        disconnected_at_ms INTEGER,
        disconnect_deadline_ms INTEGER,
        disconnect_order INTEGER,
        restart_rejoined_at_ms INTEGER,
        PRIMARY KEY (room_id, seat), UNIQUE (room_id, session_id), UNIQUE (room_id, nickname_key)
      ) STRICT;
      CREATE TABLE processed_actions (
        session_id TEXT NOT NULL REFERENCES guest_sessions(id) ON DELETE CASCADE,
        action_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        request_hash TEXT NOT NULL,
        expected_version INTEGER NOT NULL,
        outcome_json TEXT NOT NULL,
        resulting_version INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (session_id, action_id)
      ) STRICT;
      CREATE TABLE room_messages (
        sequence INTEGER PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_session_id TEXT NOT NULL,
        seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 7),
        nickname TEXT NOT NULL,
        content TEXT NOT NULL,
        sent_at_ms INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE room_voice_messages (
        message_id TEXT PRIMARY KEY NOT NULL REFERENCES room_messages(message_id) ON DELETE CASCADE,
        mime_type TEXT NOT NULL CHECK (mime_type IN ('audio/webm', 'audio/ogg', 'audio/mp4')),
        duration_ms INTEGER NOT NULL CHECK (duration_ms BETWEEN 1 AND 60000),
        data BLOB NOT NULL CHECK (length(data) BETWEEN 1 AND 1048576)
      ) STRICT;
      CREATE TABLE poker_bot_seats (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 7),
        level TEXT NOT NULL CHECK (level IN ('easy', 'normal', 'hard')),
        PRIMARY KEY (room_id, seat)
      ) STRICT;

      INSERT INTO rooms SELECT * FROM rooms_v9;
      INSERT INTO room_members SELECT * FROM room_members_v9;
      INSERT INTO processed_actions SELECT * FROM processed_actions_v9;
      INSERT INTO room_messages SELECT * FROM room_messages_v9;
      INSERT INTO room_voice_messages SELECT * FROM room_voice_messages_v9;
      INSERT INTO poker_bot_seats SELECT * FROM poker_bot_seats_v9;

      CREATE TRIGGER room_members_seat_insert BEFORE INSERT ON room_members
        WHEN NEW.seat>3 AND (SELECT game_id FROM rooms WHERE id=NEW.room_id)<>'texas-holdem'
        BEGIN SELECT RAISE(ABORT, 'room seat exceeds game capacity'); END;
      CREATE TRIGGER room_members_seat_update BEFORE UPDATE OF seat,room_id ON room_members
        WHEN NEW.seat>3 AND (SELECT game_id FROM rooms WHERE id=NEW.room_id)<>'texas-holdem'
        BEGIN SELECT RAISE(ABORT, 'room seat exceeds game capacity'); END;
      CREATE TRIGGER room_messages_seat_insert BEFORE INSERT ON room_messages
        WHEN NEW.seat>3 AND (SELECT game_id FROM rooms WHERE id=NEW.room_id)<>'texas-holdem'
        BEGIN SELECT RAISE(ABORT, 'room seat exceeds game capacity'); END;
      CREATE TRIGGER room_messages_seat_update BEFORE UPDATE OF seat,room_id ON room_messages
        WHEN NEW.seat>3 AND (SELECT game_id FROM rooms WHERE id=NEW.room_id)<>'texas-holdem'
        BEGIN SELECT RAISE(ABORT, 'room seat exceeds game capacity'); END;

      CREATE INDEX idx_rooms_cleanup ON rooms(status, cleanup_at_ms);
      CREATE INDEX idx_members_session ON room_members(session_id);
      CREATE INDEX idx_members_disconnect ON room_members(disconnect_deadline_ms);
      CREATE INDEX idx_actions_room ON processed_actions(room_id);
      CREATE INDEX idx_room_messages_room_sequence ON room_messages(room_id, sequence);
      DROP TABLE poker_bot_seats_v9;
      DROP TABLE room_voice_messages_v9;
      DROP TABLE room_messages_v9;
      DROP TABLE processed_actions_v9;
      DROP TABLE room_members_v9;
      DROP TABLE rooms_v9;
    `,
  },
  {
    version: 10,
    name: 'board_bot_seats',
    sql: `
      CREATE TABLE board_bot_seats (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL CHECK (seat IN (0, 1)),
        level TEXT NOT NULL CHECK (level IN ('easy', 'thoughtful', 'hell')),
        PRIMARY KEY (room_id, seat)
      ) STRICT;
    `,
  },
  {
    version: 11,
    name: 'poker_restart_votes',
    sql: `
      ALTER TABLE rooms ADD COLUMN poker_restart_json TEXT
        CHECK (poker_restart_json IS NULL OR json_valid(poker_restart_json));
    `,
  },
  {
    version: 12,
    name: 'room_practice_seat',
    sql: `
      ALTER TABLE rooms ADD COLUMN practice_seat INTEGER
        CHECK (practice_seat IS NULL OR (status='waiting' AND practice_seat BETWEEN 0 AND
          CASE WHEN game_id='texas-holdem' THEN 7 WHEN game_id='splendor' THEN 3 ELSE 1 END));
    `,
  },
] as const;

export class GameHallDatabase {
  readonly raw: DatabaseSync;

  constructor(databasePath: string) {
    if (databasePath !== ':memory:') fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.raw = new NodeDatabaseSync(databasePath, { timeout: 5_000 });
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
    try { this.migrate(); } catch (error) { this.raw.close(); throw error; }
  }

  transaction<T>(operation: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.raw.exec('COMMIT');
      return result;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    if (this.raw.isOpen) this.raw.close();
  }

  private migrate(): void {
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at_ms INTEGER NOT NULL
      ) STRICT;
    `);
    const applied = this.raw.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
    const versions = new Set(applied.map((row) => row.version));
    for (const migration of migrations) {
      if (versions.has(migration.version)) continue;
      this.transaction(() => {
        this.raw.exec(migration.sql);
        this.raw.prepare('INSERT INTO schema_migrations(version, name, applied_at_ms) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, Date.now());
      });
    }
    this.raw.exec('PRAGMA optimize;');
  }
}
