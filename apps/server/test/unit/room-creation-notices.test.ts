import { expect, it } from 'vitest';
import { RoomCreationNotices } from '../../src/room-creation-notices';

it('仅统计最近一分钟内的成功建房，连续建房跨分钟也不重复提醒，停满一分钟后重新计数', () => {
  const notices = new RoomCreationNotices();
  for (let i = 0; i < 8; i++) expect(notices.record('host', i * 1_000)).toBe(false);
  expect(notices.record('host', 60_000)).toBe(false);
  expect(notices.record('host', 60_001)).toBe(true);
  for (let i = 1; i <= 20; i++) {
    const now = 60_001 + i * 5_000;
    notices.sweep(now);
    expect(notices.record('host', now)).toBe(false);
  }
  for (let i = 0; i < 8; i++) expect(notices.record('host', 220_001 + i)).toBe(false);
  expect(notices.record('host', 220_009)).toBe(true);
});
