/** ============================================================
 * periods.gs — الفترات المحاسبية والإقفال
 * إنشاء الفترة تلقائيًا عند أول مستند بتاريخها؛ الإقفال يمنع الترحيل؛
 * إعادة الفتح بصلاحية خاصة وسبب إلزامي ويسجَّل في التدقيق.
 * ============================================================ */

var PERIODS = (function () {

  function list() {
    var rows = DB.readAll('periods').slice();
    rows.sort(function (a, b) {
      var d = num_(b.year) - num_(a.year);
      if (d !== 0) return d;
      return num_(b.month) - num_(a.month);
    });
    return rows;
  }

  function ensureForDate(date) {
    var ym = ymOf_(date);
    var id = 'p-' + ym.year + '-' + pad2_(ym.month);
    var hit = DB.byId('periods', id);
    if (hit) return hit;
    var row = {
      id: id, year: ym.year, month: ym.month,
      start_date: ym.year + '-' + pad2_(ym.month) + '-01',
      end_date: ym.year + '-' + pad2_(ym.month) + '-' + pad2_(lastDayOfMonth_(ym.year, ym.month)),
      status: 'open', closed_by: '', closed_at: '', reopen_reason: ''
    };
    DB.insert('periods', row, null);
    return row;
  }

  /** يرفض أي مستند بتاريخ فترة مقفلة — لا افتراضات صامتة */
  function assertDateOpen(date) {
    var p = ensureForDate(date);
    if (str_(p.status) !== 'open') {
      throw err_('PERIOD_CLOSED', 'الفترة ' + p.year + '-' + pad2_(p.month) + ' مقفلة — لا يمكن الترحيل بتاريخ ' + date);
    }
    return p;
  }

  function find_(year, month) {
    var id = 'p-' + num_(year) + '-' + pad2_(num_(month));
    var hit = DB.byId('periods', id);
    return hit || ensureForDate(year + '-' + pad2_(month) + '-01');
  }

  /** الإقفال مع قائمة تحقق: توازن الميزان + سلامة تطابق المخزون (+ تقييم عملات اختياري) */
  function close(year, month, opts, ctx) {
    var o = opts || {};
    var tb = JOURNAL.trialBalance({ from: '0000-01-01', to: '9999-12-31' });
    if (!tb.balanced) throw err_('VALIDATION', 'لا يمكن الإقفال: ميزان المراجعة غير متوازن (فرق ' + round_(tb.totals.debit - tb.totals.credit, 2) + ')');
    var integ = INVENTORY.integrityCheck();
    if (!integ.ok) throw err_('VALIDATION', 'لا يمكن الإقفال: مشاكل تطابق مخزون — ' + JSON.stringify(integ.problems));
    var reval = null;
    if (truthy_(o.run_reval)) reval = REVAL.run({}, ctx);
    var p = find_(year, month);
    if (str_(p.status) === 'closed') throw err_('VALIDATION', 'الفترة مقفلة مسبقًا');
    DB.update('periods', p.id, { status: 'closed', closed_by: ctx.user_id, closed_at: nowISO_() }, ctx);
    writeAudit_(ctx, 'periods.close', 'periods', p.id, { status: 'open' }, { status: 'closed', reval: reval ? reval.journal_id : null }, str_(o.reason || ''));
    return { period: DB.byId('periods', p.id), reval: reval };
  }

  /** فتح فترة مقفلة: صلاحية خاصة + سبب إلزامي + تدقيق (متطلب الرقابة) */
  function reopen(year, month, reason, ctx) {
    if (!str_(reason)) throw err_('VALIDATION', 'سبب إعادة فتح الفترة إلزامي');
    var p = find_(year, month);
    DB.update('periods', p.id, { status: 'open', reopen_reason: str_(reason) }, ctx);
    writeAudit_(ctx, 'periods.reopen', 'periods', p.id, { status: 'closed' }, { status: 'open' }, str_(reason));
    return DB.byId('periods', p.id);
  }

  return { list: list, ensureForDate: ensureForDate, assertDateOpen: assertDateOpen, close: close, reopen: reopen };
})();
