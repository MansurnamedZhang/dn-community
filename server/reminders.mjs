// Per-person, per-event key keeps the reminder unique across scans, even for a host who signs up.
export function dueReminders(sql, now = Date.now()) {
  return sql.run(
    `WITH participants(entryId,userId) AS (
      SELECT entryId,userId FROM attendees UNION SELECT id,authorId FROM entries WHERE kind='event'
    )
    INSERT OR IGNORE INTO notices (id,userId,text,createdAt,entryId,read)
    SELECT 'reminder:' || e.id || ':' || p.userId, p.userId,
      '活动「' || e.title || '」将于 ' || strftime('%H:%M', e.startsAt / 1000, 'unixepoch', '+8 hours') ||
        ' 开始，地点为' || e.location, ?, e.id, 0
    FROM participants p
    JOIN entries e ON e.id=p.entryId
    JOIN members m ON m.id=p.userId
    WHERE m.active=1 AND e.cancelled=0 AND e.startsAt>? AND e.startsAt<=?
      AND NOT EXISTS (SELECT 1 FROM event_controls c WHERE c.entryId=e.id AND c.hidden=1)`,
    now,
    now,
    now + 3600000,
  )
}
