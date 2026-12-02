import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { GameHallDatabase } from '../../src/database';

describe('GameHallDatabase', () => {
  it('启用 WAL、外键并只执行一次版本迁移', () => {
    const database = new GameHallDatabase(':memory:');
    try {
      expect((database.raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('memory');
      expect((database.raw.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys).toBe(1);
      expect(database.raw.prepare('SELECT version, name FROM schema_migrations').all()).toEqual([
        { version: 1, name: 'initial_schema' },
        { version: 2, name: 'server_runtime_heartbeat' },
        { version: 3, name: 'room_messages' },
        { version: 4, name: 'splendor_multiplayer_rooms' },
        { version: 5, name: 'texas_holdem_rooms' },
        { version: 6, name: 'new_board_game_rooms' },
        { version: 7, name: 'room_voice_messages' },
        { version: 8, name: 'texas_holdem_bot_seats' },
      ]);
      expect(database.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='server_runtime'").get()).toEqual({ name: 'server_runtime' });
      expect(database.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='room_messages'").get()).toEqual({ name: 'room_messages' });
    } finally {
      database.close();
    }
  });

  it('v7 迁移失败可回滚，重启后仍保留 v6 文本历史且只执行一次 v7', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-voice-migration-'));
    const databasePath = path.join(directory, 'db.sqlite');
    try {
      const old = new GameHallDatabase(databasePath);
      old.raw.exec(`
        DROP TABLE poker_bot_seats;
        ALTER TABLE rooms DROP COLUMN poker_advice_enabled;
        DROP TABLE room_voice_messages;
        DELETE FROM schema_migrations WHERE version>=7;
        INSERT INTO rooms(id,code,game_id,status,created_at_ms,last_activity_ms,cleanup_at_ms)
          VALUES('legacy-room','ABC234','gomoku','waiting',1,1,100);
        INSERT INTO room_messages(message_id,room_id,sender_session_id,seat,nickname,content,sent_at_ms)
          VALUES('legacy-message','legacy-room','legacy-session',0,'老玩家','原来的消息',2);
        CREATE TRIGGER reject_v7 BEFORE INSERT ON schema_migrations WHEN NEW.version=7
        BEGIN SELECT RAISE(ABORT, 'injected v7 failure'); END;
      `);
      const history = old.raw.prepare('SELECT * FROM room_messages').all();
      old.close();
      expect(() => new GameHallDatabase(databasePath)).toThrow('injected v7 failure');

      const failed = new DatabaseSync(databasePath);
      try {
        expect(failed.prepare('SELECT * FROM room_messages').all()).toEqual(history);
        expect(failed.prepare("SELECT name FROM sqlite_master WHERE name='room_voice_messages'").get()).toBeUndefined();
        expect(failed.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()).toEqual({ version: 6 });
        failed.exec('DROP TRIGGER reject_v7');
      } finally { failed.close(); }

      for (let start = 0; start < 2; start += 1) {
        const migrated = new GameHallDatabase(databasePath);
        try {
          expect(migrated.raw.prepare('SELECT * FROM room_messages').all()).toEqual(history);
          expect(migrated.raw.prepare('SELECT * FROM room_voice_messages').all()).toEqual([]);
          expect(migrated.raw.prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version=7').get()).toEqual({ count: 1 });
          expect(migrated.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
        } finally { migrated.close(); }
      }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
