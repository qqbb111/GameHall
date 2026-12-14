const windowMs = 60_000;
const threshold = 9;

// Only successful creates count. Once notified, keep just the last activity
// until the guest has gone a full minute without creating a room.
export class RoomCreationNotices {
  private readonly sessions = new Map<string, { recent: number[]; notified: boolean }>();

  record(sessionId: string, nowMs = Date.now()): boolean {
    const previous = this.sessions.get(sessionId);
    const recent = previous?.recent.filter(time => time > nowMs - windowMs) ?? [];
    if (previous?.notified && recent.length) {
      previous.recent[0] = nowMs;
      return false;
    }
    recent.push(nowMs);
    const notify = recent.length === threshold;
    this.sessions.set(sessionId, { recent: notify ? [nowMs] : recent, notified: notify });
    return notify;
  }

  sweep(nowMs = Date.now()): void {
    for (const [id, { recent }] of this.sessions) {
      if (recent.at(-1)! <= nowMs - windowMs) this.sessions.delete(id);
    }
  }
}
