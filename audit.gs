/** ============================================================
 * audit.gs — سجل التدقيق (append-only: إدراج فقط عبر DB، والتعديل محظور في db.gs)
 * ============================================================ */

/**
 * ctx: { user_id, device_id } — قد يكون null في التهيئة
 * before/after: كائنات تُخزَّن JSON
 */
function writeAudit_(ctx, action, entity, entityId, before, after, reason) {
  DB.insert('audit_log', {
    id: uuid_(),
    ts: nowISO_(),
    user_id: ctx ? str_(ctx.user_id) : '',
    device_id: ctx ? str_(ctx.device_id) : '',
    action: str_(action),
    entity: str_(entity),
    entity_id: str_(entityId || ''),
    before: before || null,
    after: after || null,
    reason: str_(reason || '')
  }, null);
}

var AUDIT = (function () {
  /** قائمة مع فلاتر: from/to (بالتاريخ)، user_id، q (بحث حر في action/entity/entity_id/reason) */
  function list(p) {
    var from = str_(p.from), to = str_(p.to);
    var uid = str_(p.user_id), q = str_(p.q).toLowerCase();
    var page = Math.max(1, num_(p.page) || 1);
    var size = CFG.PAGE_SIZE;

    var rows = DB.readAll('audit_log').filter(function (r) {
      var d = str_(r.ts).slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (uid && str_(r.user_id) !== uid) return false;
      if (q) {
        var hay = (str_(r.action) + ' ' + str_(r.entity) + ' ' + str_(r.entity_id) + ' ' + str_(r.reason)).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    rows.sort(function (a, b) { return str_(b.ts).localeCompare(str_(a.ts)); });

    var start = (page - 1) * size;
    var pageRows = rows.slice(start, start + size).map(function (r) {
      var u = DB.byId('users', r.user_id);
      return {
        id: r.id, ts: r.ts, user: u ? u.name : str_(r.user_id),
        device_id: r.device_id, action: r.action, entity: r.entity, entity_id: r.entity_id,
        before: r.before, after: r.after, reason: r.reason
      };
    });
    return { rows: pageRows, page: page, total: rows.length, has_more: (start + size) < rows.length };
  }
  return { list: list };
})();
