/** ============================================================
 * settings.gs — الإعدادات (مفتاح → قيمة JSON): كل الأرقام القابلة للضبط هنا
 * ============================================================ */

var SETTINGS = (function () {
  function all() {
    var rows = DB.readAll('settings');
    var o = {};
    rows.forEach(function (r) { o[str_(r.key)] = r.value; });
    return o;
  }

  function get(key, dflt) {
    var hit = DB.find('settings', function (x) { return str_(x.key) === str_(key); });
    if (!hit.length) return dflt;
    var v = hit[0].value;
    return (v === null || v === undefined) ? dflt : v;
  }

  function getNum(key, dflt) { return num_(get(key, dflt)); }

  function set(key, value, ctx, reason) {
    if (!str_(key)) throw err_('VALIDATION', 'مفتاح الإعداد مطلوب');
    var before = get(key, null);
    // جدول settings بلا عمود id — التحديث عبر شرط المفتاح حصرًا
    var updated = DB.updateWhere('settings',
      function (r) { return str_(r.key) === str_(key); },
      { key: str_(key), value: value, updated_by: ctx.user_id, updated_at: nowISO_() },
      ctx
    );
    if (!updated) {
      DB.insert('settings', { key: str_(key), value: value, updated_by: ctx.user_id, updated_at: nowISO_() }, ctx);
    }
    writeAudit_(ctx, 'settings.set', 'settings', key, before, value, str_(reason || ''));
    return value;
  }

  function baseCurrency() { return str_(get('base_currency', CFG.BASE_CURRENCY_DEFAULT)); }

  return { all: all, get: get, getNum: getNum, set: set, baseCurrency: baseCurrency };
})();
