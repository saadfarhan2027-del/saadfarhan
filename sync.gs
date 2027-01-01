/** ============================================================
 * sync.gs — طبقة المزامنة للعمل دون اتصال (M6)
 * - pull: سحب تزايدي من change_log بمؤشر لكل جهاز (device_sync_state).
 * - push: دفع دفعة عمليات من طابور الجهاز؛ كل عملية تمر عبر route_ الكامل
 *   (جلسة + صلاحية + قفل + idempotency) فلا تكرار ولا تجاوز صلاحيات دون اتصال.
 * - التعارض: إن أرسل الجهاز عملية مع "_gv" (آخر نسخة رآها للكيان) ووصل تعديل
 *   أحدث بعدها → حالة conflict لحل يدوي — المستندات المالية المرحّلة لا تُعدل
 *   أصلًا (تصحيح بقيد عكسي) فلا تعارض ماليًا.
 * ============================================================ */

var SYNC = (function () {

  function lastVersionFor_(entity, entityId) {
    var max = 0;
    DB.find('change_log', function (r) {
      return str_(r.entity) === str_(entity) && str_(r.entity_id) === str_(entityId);
    }).forEach(function (r) { if (num_(r.version) > max) max = num_(r.version); });
    return max;
  }

  /** سحب التغييرات منذ المؤشر — العميل يحدّث لقطاته عند وجود تغييرات */
  function pull(p, ctx) {
    var cursor = num_(p && p.cursor) || 0;
    var rows = DB.find('change_log', function (r) { return num_(r.version) > cursor; });
    var maxV = cursor;
    rows.forEach(function (r) { if (num_(r.version) > maxV) maxV = num_(r.version); });
    if (str_(ctx.device_id)) {
      var hit = DB.find('device_sync_state', function (r) { return str_(r.device_id) === str_(ctx.device_id); });
      var state = { device_id: str_(ctx.device_id), pull_cursor: String(maxV), last_sync_at: nowISO_() };
      if (hit.length) DB.updateWhere('device_sync_state', function (r) { return str_(r.device_id) === str_(ctx.device_id); }, state, ctx);
      else { state.id = ''; DB.insert('device_sync_state', state, ctx); }
    }
    var slice = rows.length > 500 ? rows.slice(rows.length - 500) : rows;
    return {
      cursor: maxV,
      changes: slice.map(function (r) {
        return { entity: r.entity, entity_id: r.entity_id, op: r.op, version: num_(r.version) };
      }),
      total: rows.length
    };
  }

  /**
   * دفع دفعة من الطابور: p.ops = [{client_op_id, action, params, _entity?, _entity_id?, _gv?}]
   * كل عملية تعيد: applied | duplicate | rejected(+error) | conflict(+server_version)
   * قطع الاتصال أثناء الدفع آمن: المطبق يعود duplicate عند الإعادة.
   */
  function pushBatch(p, ctx) {
    var ops = (p && p.ops) || [];
    if (ops.length > 50) throw err_('VALIDATION', 'الحد 50 عملية في الدفعة');
    var results = [];
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      var opId = str_(op.client_op_id);
      if (!opId) { results.push({ status: 'rejected', error: { code: 'VALIDATION', message_ar: 'عملية بلا معرّف تفرّد' } }); continue; }
      if (op._entity && op._entity_id && num_(op._gv) > 0) {
        var serverV = lastVersionFor_(op._entity, op._entity_id);
        if (serverV > num_(op._gv)) {
          results.push({ client_op_id: opId, status: 'conflict', entity: op._entity, entity_id: op._entity_id, server_version: serverV });
          continue;
        }
      }
      var res = route_({
        action: str_(op.action),
        params: op.params || {},
        session_token: str_(p.session_token || ''),
        device_id: str_(ctx.device_id || ''),
        client_op_id: opId
      });
      if (res.ok) {
        results.push({ client_op_id: opId, status: res.duplicate ? 'duplicate' : 'applied', data: res.data });
      } else {
        results.push({ client_op_id: opId, status: 'rejected', error: res.error });
      }
    }
    return { results: results };
  }

  /** ملخص حالة المزامنة للرأس العلوي */
  function status(p, ctx) {
    var pendingApprovals = DB.find('approvals', function (a) { return str_(a.status) === 'pending'; }).length;
    var newAlerts = DB.find('alerts', function (a) { return str_(a.status) === 'new'; }).length;
    var mine = null;
    if (str_(ctx.device_id)) {
      var hit = DB.find('device_sync_state', function (r) { return str_(r.device_id) === str_(ctx.device_id); });
      mine = hit.length ? num_(hit[0].pull_cursor) : 0;
    }
    return { pending_approvals: pendingApprovals, new_alerts: newAlerts, my_cursor: mine, server_time: nowISO_() };
  }

  return { pull: pull, pushBatch: pushBatch, status: status, lastVersionFor: lastVersionFor_ };
})();
