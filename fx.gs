/** ============================================================
 * fx.gs — أسعار الصرف: إدخال يدوي بتاريخ (سعر واحد لكل عملة/يوم)
 * rate_to_base = كم من عملة الأساس (YER) مقابل 1 من العملة الأجنبية.
 * الغياب لا يُفترض بصمت: getRateOrThrow يرفض المستند عند غياب سعر التاريخ.
 * ============================================================ */

var FX = (function () {

  function currenciesActive_() {
    return DB.find('currencies', function (c) { return truthy_(c.is_active); });
  }
  function currencyByCode_(code) {
    var hit = DB.find('currencies', function (c) { return str_(c.code) === str_(code); });
    return hit.length ? hit[0] : null;
  }

  function list(limit) {
    var rows = DB.readAll('fx_rates').slice();
    rows.sort(function (a, b) {
      var d = str_(b.date).localeCompare(str_(a.date));
      if (d !== 0) return d;
      return str_(b.created_at).localeCompare(str_(a.created_at));
    });
    return rows.slice(0, num_(limit) || 100).map(function (r) {
      var u = DB.byId('users', r.entered_by);
      return {
        id: r.id, date: r.date, currency_code: r.currency_code,
        rate_to_base: r.rate_to_base, source: r.source,
        entered_by: u ? u.name : str_(r.entered_by), created_at: r.created_at
      };
    });
  }

  /** سعر تاريخ معين — الأساس يعيد 1 دائمًا؛ غير موجود → null */
  function getRate(date, currency) {
    if (str_(currency) === SETTINGS.baseCurrency()) return { rate_to_base: 1, source: 'base', date: str_(date) };
    var hit = DB.find('fx_rates', function (r) {
      return str_(r.date) === str_(date) && str_(r.currency_code) === str_(currency);
    });
    return hit.length ? hit[0] : null;
  }

  function getRateOrThrow(date, currency) {
    var r = getRate(date, currency);
    if (!r) throw err_('FX_MISSING', 'لا يوجد سعر صرف لعملة ' + currency + ' بتاريخ ' + date + ' — أدخله من شاشة أسعار الصرف');
    return r;
  }

  function latestFor(currency) {
    var rows = DB.find('fx_rates', function (r) { return str_(r.currency_code) === str_(currency); });
    if (!rows.length) return null;
    rows.sort(function (a, b) { return str_(b.date).localeCompare(str_(a.date)); });
    return rows[0];
  }

  /** إضافة/تحديث سعر يوم — كل تغيير يُسجَّل في التدقيق بالقيمة قبل/بعد */
  function setRate(p, ctx) {
    var date = str_(p.date);
    var code = str_(p.currency_code);
    var rate = num_(p.rate_to_base);
    if (!isValidDateStr_(date)) throw err_('VALIDATION', 'تاريخ غير صالح: ' + date);
    if (!code) throw err_('VALIDATION', 'العملة مطلوبة');
    if (!(rate > 0)) throw err_('VALIDATION', 'السعر يجب أن يكون رقمًا موجبًا');
    var base = SETTINGS.baseCurrency();
    if (code === base) throw err_('VALIDATION', 'عملة الأساس ' + base + ' لا تحتاج سعرًا');
    var cur = currencyByCode_(code);
    if (!cur || !truthy_(cur.is_active)) throw err_('VALIDATION', 'عملة غير موجودة أو موقوفة: ' + code);

    var before = getRate(date, code);
    var obj = {
      date: date, currency_code: code, rate_to_base: rate,
      source: str_(p.source || 'manual'), entered_by: ctx.user_id, created_at: nowISO_()
    };
    var row;
    if (before) {
      row = DB.update('fx_rates', before.id, obj, ctx);
    } else {
      obj.id = uuid_();
      row = DB.insert('fx_rates', obj, ctx);
    }
    writeAudit_(ctx, 'fx.set_rate', 'fx_rates', row.id,
      before ? { date: before.date, currency: code, rate: before.rate_to_base } : null,
      { date: date, currency: code, rate: rate }, str_(p.reason || ''));
    return row;
  }

  return { list: list, getRate: getRate, getRateOrThrow: getRateOrThrow, latestFor: latestFor, setRate: setRate };
})();
