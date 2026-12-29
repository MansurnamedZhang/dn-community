// Used both when serializing a snapshot and when serving a previously issued image URL.
// Ordinary members retain access while they have a seat or an outstanding payment.
export const blockedEvents = `
  SELECT c.entryId FROM event_controls c JOIN entries e ON e.id=c.entryId
  WHERE c.hidden=1 AND ?<>'admin' AND e.authorId<>?
    AND NOT EXISTS (SELECT 1 FROM attendees a WHERE a.entryId=c.entryId AND a.userId=?)
    AND NOT EXISTS (SELECT 1 FROM event_payments p
      WHERE p.entryId=c.entryId AND p.memberId=? AND p.status<>'refunded')`

export const viewerParams = (role, id) => [role, id, id, id]
