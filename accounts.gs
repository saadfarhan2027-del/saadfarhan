/** ============================================================
 * accounts.gs — شجرة الحسابات: إنشاء/تعديل محدود/أرشفة (لا حذف نهائي)
 * القاعدة: القيد على الحسابات الورقية فقط؛ النوع يجب أن يطابق الأب.
 * ============================================================ */

var ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'];

var ACCOUNTS = (function () {
  function list() {
    var rows = DB.readAll('accounts').slice();
    rows.sort(function (a, b) { return str_(a.code).localeCompare(str_(b.code), 'en'); });
    return rows.map(function (a) {
      return {
        id: a.id, code: a.code, name_ar: a.name_ar, name_en: a.name_en,
        type: a.type, subtype: a.subtype, parent_id: a.parent_id,
        is_leaf: a.is_leaf, currency_mode: a.currency_mode,
        is_monetary_fx: a.is_monetary_fx, is_active: a.is_active
      };
    });
  }

  function byCode(code) {
    var hit = DB.find('accounts', function (a) { return str_(a.code) === str_(code); });
    return hit.length ? hit[0] : null;
  }

  function assertValidParent_(parentId, type) {
    if (!str_(parentId)) return; // جذر بلا أب مسموح للمجموعات الرئيسية
    var parent = DB.byId('accounts', parentId);
    if (!parent) throw err_('VALIDATION', 'الحساب الأب غير موجود');
    if (truthy_(parent.is_leaf)) throw err_('VALIDATION', 'لا يمكن وضع حساب تحت حساب ورقي — اختر مجموعة');
    if (str_(parent.type) !== str_(type)) throw err_('VALIDATION', 'نوع الحساب يجب أن يطابق نوع الأب');
    return parent;
  }

  function create(p, ctx) {
    var code = str_(p.code).trim();
    var nameAr = str_(p.name_ar).trim();
    if (!code || !nameAr) throw err_('VALIDATION', 'الكود والاسم مطلوبان');
    if (ACCOUNT_TYPES.indexOf(str_(p.type)) < 0) throw err_('VALIDATION', 'نوع حساب غير صالح');
    if (byCode(code)) throw err_('VALIDATION', 'الكود مستخدم مسبقًا: ' + code);
    assertValidParent_(p.parent_id, p.type);
    var hasParent = !!str_(p.parent_id);
    var row = {
      id: uuid_(), code: code, name_ar: nameAr, name_en: str_(p.name_en || ''),
      type: str_(p.type), subtype: str_(p.subtype || ''),
      parent_id: str_(p.parent_id || ''),
      is_leaf: truthy_(p.is_leaf === undefined ? true : p.is_leaf),
      currency_mode: str_(p.currency_mode || 'multi'),
      is_monetary_fx: truthy_(p.is_monetary_fx), is_active: true
    };
    if (!hasParent && row.is_leaf) throw err_('VALIDATION', 'حساب جذري يجب أن يكون مجموعة');
    DB.insert('accounts', row, ctx);
    writeAudit_(ctx, 'accounts.create', 'accounts', row.id, null, row, str_(p.reason || ''));
    return row;
  }

  /** تعديل محدود: الأسماء والنوع الفرعي وخصائص العملات — الكود غير قابل للتغيير */
  function update(id, patch, ctx) {
    var acc = DB.byId('accounts', id);
    if (!acc) throw err_('NOT_FOUND', 'حساب غير موجود');
    var before = { name_ar: acc.name_ar, name_en: acc.name_en, subtype: acc.subtype, is_monetary_fx: acc.is_monetary_fx };
    var after = {};
    ['name_ar', 'name_en', 'subtype'].forEach(function (k) {
      if (patch[k] !== undefined) { after[k] = str_(patch[k]); }
    });
    if (patch.is_monetary_fx !== undefined) after.is_monetary_fx = truthy_(patch.is_monetary_fx);
    DB.update('accounts', id, after, ctx);
    writeAudit_(ctx, 'accounts.update', 'accounts', id, before, after, str_(patch.reason || ''));
    return DB.byId('accounts', id);
  }

  /** أرشفة (لا حذف نهائي): يشترط لا أبناء نشطين ولا قيود مرتبطة */
  function archive(id, reason, ctx) {
    var acc = DB.byId('accounts', id);
    if (!acc) throw err_('NOT_FOUND', 'حساب غير موجود');
    var children = DB.find('accounts', function (a) {
      return str_(a.parent_id) === str_(id) && truthy_(a.is_active);
    });
    if (children.length) throw err_('VALIDATION', 'لا يمكن أرشفة حساب له أبناء نشطون');
    var used = DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(id); });
    if (used.length) throw err_('VALIDATION', 'الحساب له قيود مرتبطة — لا يمكن أرشفته');
    DB.update('accounts', id, { is_active: false }, ctx);
    writeAudit_(ctx, 'accounts.archive', 'accounts', id, { is_active: true }, { is_active: false }, str_(reason || ''));
    return true;
  }

  /** تحقق يُستخدم في محرك القيود: حساب ورقي نشط */
  function assertLeafActive(id) {
    var acc = DB.byId('accounts', id);
    if (!acc) throw err_('VALIDATION', 'حساب غير موجود: ' + id);
    if (!truthy_(acc.is_active)) throw err_('VALIDATION', 'حساب مؤرشف: ' + acc.code + ' ' + acc.name_ar);
    if (!truthy_(acc.is_leaf)) throw err_('VALIDATION', 'لا يجوز القيد على مجموعة — اختر حسابًا ورقيًا: ' + acc.code);
    return acc;
  }

  return { list: list, byCode: byCode, create: create, update: update, archive: archive, assertLeafActive: assertLeafActive };
})();
