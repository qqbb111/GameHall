import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
        { version: 9, name: 'texas_holdem_eight_seats' },
        { version: 10, name: 'board_bot_seats' },
        { version: 11, name: 'poker_restart_votes' },
        { version: 12, name: 'room_practice_seat' },
      ]);
      expect(database.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='server_runtime'").get()).toEqual({ name: 'server_runtime' });
      expect(database.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='room_messages'").get()).toEqual({ name: 'room_messages' });
    } finally {
      database.close();
    }
  });

  it('migrates a four-seat database without changing state, receipts, text, voice or bot settings', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-poker-migration-'));
    const databasePath = path.join(directory, 'db.sqlite');
    const old = new DatabaseSync(databasePath);
    const tables = ['rooms', 'room_members', 'processed_actions', 'room_messages', 'room_voice_messages', 'poker_bot_seats'];
    try {
      old.exec(readFileSync(new URL('../fixtures/v8-poker.sql', import.meta.url), 'utf8'));
      old.exec(`
        INSERT INTO guest_sessions VALUES('s0','hash0',1,2,100),('s7','hash7',1,2,100);
        INSERT INTO rooms(id,code,game_id,status,state_schema_version,state_json,created_at_ms,last_activity_ms,cleanup_at_ms,poker_advice_enabled)
          VALUES('room','ABC234','texas-holdem','active',3,'{"kind":"texas-holdem","playerCount":3}',1,2,100,1);
        INSERT INTO room_members(room_id,seat,session_id,nickname,nickname_key,joined_at_ms)
          VALUES('room',0,'s0','旧玩家','旧玩家',1);
        INSERT INTO processed_actions VALUES('s0','action','room','hash',2,'{"ok":true}',3,4);
        INSERT INTO room_messages VALUES(42,'message','room','s0',0,'旧玩家','原始消息',5);
        INSERT INTO room_voice_messages VALUES('message','audio/ogg',500,X'00FFA2');
        INSERT INTO poker_bot_seats VALUES('room',3,'hard');
      `);
      expect(() => old.exec("UPDATE rooms SET host_seat=7 WHERE id='room'")).toThrow(/CHECK constraint failed/);
      const before = tables.map((table) => old.prepare(`SELECT * FROM ${table}`).all());
      old.exec(`CREATE TRIGGER reject_v9 BEFORE INSERT ON schema_migrations WHEN NEW.version=9
        BEGIN SELECT RAISE(ABORT, 'injected v9 failure'); END;`);
      old.close();
      expect(() => new GameHallDatabase(databasePath)).toThrow('injected v9 failure');
      const rollback = new DatabaseSync(databasePath);
      try {
        expect(tables.map((table) => rollback.prepare(`SELECT * FROM ${table}`).all())).toEqual(before);
        expect(() => rollback.exec("UPDATE rooms SET host_seat=7 WHERE id='room'")).toThrow(/CHECK constraint failed/);
        rollback.exec('DROP TRIGGER reject_v9');
      } finally { rollback.close(); }

      const upgraded = new GameHallDatabase(databasePath);
      try {
        const expected = before.map((rows, index) => index === 0 ? rows.map((row) => ({ ...row, poker_restart_json: null, practice_seat: null })) : rows);
        expect(tables.map((table) => upgraded.raw.prepare(`SELECT * FROM ${table}`).all())).toEqual(expected);
        upgraded.raw.exec(`
          UPDATE rooms SET host_seat=7 WHERE id='room';
          INSERT INTO room_members(room_id,seat,session_id,nickname,nickname_key,joined_at_ms) VALUES('room',7,'s7','新玩家','新玩家',7);
          INSERT INTO poker_bot_seats VALUES('room',6,'normal');
          INSERT INTO room_messages VALUES(43,'new-message','room','s7',7,'新玩家','新座位的消息',8);
        `);
        expect(upgraded.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
        expect(upgraded.raw.prepare('SELECT sequence, seat FROM room_messages ORDER BY sequence').all())
          .toEqual([{ sequence: 42, seat: 0 }, { sequence: 43, seat: 7 }]);
        upgraded.raw.exec("DELETE FROM rooms WHERE id='room'");
        expect(tables.map((table) => upgraded.raw.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()))
          .toEqual(tables.map(() => ({ count: 0 })));
      } finally { upgraded.close(); }
    } finally {
      if (old.isOpen) old.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('adds the restart vote field to an existing v10 database without changing room data', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-poker-vote-migration-'));
    const databasePath = path.join(directory, 'db.sqlite');
    try {
      const old = new GameHallDatabase(databasePath);
      old.raw.exec(`
        ALTER TABLE rooms DROP COLUMN practice_seat;
        ALTER TABLE rooms DROP COLUMN poker_restart_json;
        DELETE FROM schema_migrations WHERE version>=11;
        INSERT INTO guest_sessions VALUES('host','token',1,2,100);
        INSERT INTO rooms(id,code,game_id,status,version,round_no,state_schema_version,state_json,
          created_at_ms,last_activity_ms,cleanup_at_ms,poker_advice_enabled)
          VALUES('room','ABC234','texas-holdem','active',12,2,4,'{"kind":"texas-holdem"}',1,2,100,1);
        INSERT INTO room_members(room_id,seat,session_id,nickname,nickname_key,ready,joined_at_ms)
          VALUES('room',0,'host','旧玩家','旧玩家',1,1);
        INSERT INTO poker_bot_seats VALUES('room',2,'hard');
        INSERT INTO processed_actions VALUES('host','action','room','hash',11,'{"ok":true}',12,2);
      `);
      const tables = ['rooms', 'room_members', 'poker_bot_seats', 'processed_actions'];
      const before = tables.map((table) => old.raw.prepare(`SELECT * FROM ${table}`).all());
      old.close();
      for (let startup = 0; startup < 2; startup++) {
        const migrated = new GameHallDatabase(databasePath);
        try {
          const expected = before.map((rows, index) => index === 0 ? rows.map((row) => ({ ...row, poker_restart_json: null, practice_seat: null })) : rows);
          expect(tables.map((table) => migrated.raw.prepare(`SELECT * FROM ${table}`).all())).toEqual(expected);
          expect(migrated.raw.prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version=11').get()).toEqual({ count: 1 });
          expect(migrated.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
        } finally { migrated.close(); }
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('upgrades a v11 waiting room with a nullable practice seat and preserves its saved settings', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-practice-migration-'));
    const databasePath = path.join(directory, 'db.sqlite');
    try {
      const old = new GameHallDatabase(databasePath);
      old.raw.exec(`
        ALTER TABLE rooms DROP COLUMN practice_seat;
        DELETE FROM schema_migrations WHERE version=12;
        INSERT INTO rooms(id,code,game_id,status,version,created_at_ms,last_activity_ms,cleanup_at_ms,poker_advice_enabled)
          VALUES('room','ABC234','texas-holdem','waiting',16,1,2,100,1);
        INSERT INTO guest_sessions VALUES('owner','token',1,2,100);
        INSERT INTO room_members(room_id,seat,session_id,nickname,nickname_key,joined_at_ms)
          VALUES('room',0,'owner','房主','房主',1);
        INSERT INTO poker_bot_seats VALUES('room',5,'hard');
      `);
      const previous = old.raw.prepare('SELECT * FROM rooms WHERE id=?').get('room');
      old.close();
      const migrated = new GameHallDatabase(databasePath);
      try {
        expect(migrated.raw.prepare('SELECT * FROM rooms WHERE id=?').get('room')).toEqual({ ...previous, practice_seat: null });
        expect(migrated.raw.prepare('SELECT seat, level FROM poker_bot_seats WHERE room_id=?').all('room')).toEqual([{ seat: 5, level: 'hard' }]);
        expect(() => migrated.raw.exec("UPDATE rooms SET practice_seat=8 WHERE id='room'")).toThrow(/CHECK constraint failed/);
        migrated.raw.exec("UPDATE rooms SET practice_seat=0 WHERE id='room'");
        expect(() => migrated.raw.exec("UPDATE rooms SET status='active' WHERE id='room'")).toThrow(/CHECK constraint failed/);
        expect(migrated.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      } finally { migrated.close(); }
      const restarted = new GameHallDatabase(databasePath);
      try {
        expect(restarted.raw.prepare('SELECT practice_seat FROM rooms WHERE id=?').get('room')).toEqual({ practice_seat: 0 });
        expect(restarted.raw.prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version=12').get()).toEqual({ count: 1 });
      } finally { restarted.close(); }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it('v7 迁移失败可回滚，重启后仍保留 v6 文本历史且只执行一次 v7', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gamehall-voice-migration-'));
    const databasePath = path.join(directory, 'db.sqlite');
    try {
      const old = new GameHallDatabase(databasePath);
      old.raw.exec(`
        DROP TABLE board_bot_seats;
        DROP TABLE poker_bot_seats;
        ALTER TABLE rooms DROP COLUMN practice_seat;
        ALTER TABLE rooms DROP COLUMN poker_restart_json;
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
