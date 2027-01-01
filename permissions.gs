/** ============================================================
 * permissions.gs — فهرس الصلاحيات، الأدوار الافتراضية، ومحرك الفرض في الخادم
 * القاعدة: الدور 'admin' يتجاوز كل الفحوص؛ التجاوزات الفردية (deny تسبق grant).
 * ============================================================ */

/** [code, module, name_ar, risk] — يُزرع في جدول permissions عند التهيئة */
var PERMISSION_SEED = [
  ['pos.sell', 'المبيعات', 'إنشاء فاتورة بيع', 'medium'],
  ['pos.below_cost', 'المبيعات', 'بيع بأقل من التكلفة', 'high'],
  ['pos.oversell', 'المبيعات', 'بيع كمية أكبر من المتاح', 'high'],
  ['pos.discount_threshold', 'المبيعات', 'خصم يتجاوز الحد المضبوط', 'high'],
  ['pos.credit_override', 'المبيعات', 'تجاوز حد الائتمان', 'high'],
  ['invoices.void', 'المبيعات', 'إلغاء فاتورة مرحّلة', 'high'],
  ['invoices.return', 'المبيعات', 'إنشاء مرتجع', 'medium'],
  ['purchases.manage', 'المشتريات', 'إنشاء/تعديل فواتير الشراء', 'medium'],
  ['inventory.items', 'المخزون', 'إدارة الأصناف والفئات والأسعار', 'medium'],
  ['inventory.count_post', 'المخزون', 'ترحيل الجرد وتعديلاته', 'high'],
  ['cash.receipt', 'الصندوق', 'سند قبض', 'medium'],
  ['cash.payment', 'الصندوق', 'سند صرف', 'high'],
  ['cash.transfer', 'الصندوق', 'تحويل بين الحسابات', 'medium'],
  ['cash.shift_close', 'الصندوق', 'إقفال الوردية', 'medium'],
  ['customers.manage', 'الذمم', 'إدارة العملاء', 'medium'],
  ['suppliers.manage', 'الذمم', 'إدارة الموردين', 'medium'],
  ['credit.limits', 'الذمم', 'تعديل حدود الائتمان', 'high'],
  ['debts.case_manage', 'الديون', 'إدارة حالات الديون', 'medium'],
  ['debts.provision_run', 'الديون', 'تشغيل المخصص', 'high'],
  ['debts.writeoff_request', 'الديون', 'طلب إعدام دين', 'high'],
  ['debts.writeoff_approve', 'الديون', 'اعتماد الإعدام', 'critical'],
  ['debts.recovery', 'الديون', 'استرداد دين معدوم', 'high'],
  ['wallets.manage', 'المحافظ', 'إدارة المحافظ والقنوات', 'critical'],
  ['wallets.notifications_view', 'المحافظ', 'رؤية الإشعارات الخام', 'low'],
  ['wallets.match', 'المحافظ', 'المطابقة اليدوية', 'medium'],
  ['wallets.post_approve', 'المحافظ', 'اعتماد التحصيل وترحيله', 'high'],
  ['wallets.devices', 'المحافظ', 'إدارة أجهزة الالتقاط', 'high'],
  ['accounting.manual_journal', 'المحاسبة', 'إنشاء قيد يدوي', 'high'],
  ['accounting.post', 'المحاسبة', 'ترحيل القيود', 'high'],
  ['accounting.reverse', 'المحاسبة', 'عكس قيد مرحّل', 'critical'],
  ['accounting.fx_rates', 'المحاسبة', 'إدخال/تحديث أسعار الصرف', 'high'],
  ['accounting.period_close', 'المحاسبة', 'إقفال فترة', 'critical'],
  ['accounting.period_reopen', 'المحاسبة', 'فتح فترة مقفلة', 'critical'],
  ['reports.financial', 'التقارير', 'التقارير المالية (ميزان/أستاذ)', 'medium'],
  ['reports.sales', 'التقارير', 'تقارير المبيعات', 'low'],
  ['audit.view', 'الرقابة', 'قراءة سجل التدقيق', 'low'],
  ['admin.users', 'الإدارة', 'إدارة المستخدمين والأدوار والصلاحيات', 'critical'],
  ['admin.settings', 'الإدارة', 'إعدادات النظام وشجرة الحسابات', 'critical']
];

/** [code, name_ar] */
var ROLE_SEED = [
  ['admin', 'مدير'],
  ['accountant', 'محاسب'],
  ['cashier', 'أمين صندوق'],
  ['storekeeper', 'أمين مخزن'],
  ['sales', 'مبيعات']
];

/** صلاحيات الأدوار الافتراضية — '*' يعني كل الفهرس (admin فقط) */
var ROLE_DEFAULT_PERMISSIONS = {
  admin: '*',
  accountant: [
    'cash.receipt', 'cash.payment', 'cash.transfer',
    'accounting.manual_journal', 'accounting.post', 'accounting.reverse', 'accounting.fx_rates',
    'accounting.period_close', 'accounting.period_reopen',
    'reports.financial', 'reports.sales', 'audit.view',
    'customers.manage', 'suppliers.manage', 'credit.limits',
    'debts.case_manage', 'debts.provision_run', 'debts.writeoff_request',
    'wallets.notifications_view', 'wallets.match', 'wallets.post_approve',
    'inventory.items', 'invoices.return', 'purchases.manage'
  ],
  cashier: [
    'pos.sell', 'cash.receipt', 'cash.payment', 'cash.transfer', 'cash.shift_close',
    'reports.sales', 'wallets.notifications_view', 'wallets.match', 'wallets.post_approve'
  ],
  storekeeper: ['inventory.items', 'inventory.count_post', 'purchases.manage', 'reports.sales'],
  sales: ['pos.sell', 'invoices.return', 'reports.sales']
};

var PERMS = (function () {
  function roleOf(user) {
    if (!user) return null;
    return DB.byId('roles', user.role_id);
  }

  /** الفرض النهائي: دور مدير → true؛ وإلا صلاحية الدور ثم التجاوزات الفردية */
  function has(user, code) {
    if (!user || !truthy_(user.is_active)) return false;
    var role = roleOf(user);
    if (!role) return false;
    if (str_(role.code) === 'admin') return true;

    var allowed = false;
    var rp = DB.find('role_permissions', function (r) {
      return str_(r.role_id) === str_(role.id) && str_(r.permission_code) === code;
    });
    for (var i = 0; i < rp.length; i++) if (truthy_(rp[i].allowed)) { allowed = true; break; }

    var ov = DB.find('user_permission_overrides', function (r) {
      return str_(r.user_id) === str_(user.id) && str_(r.permission_code) === code;
    });
    var today = todayISO_();
    for (var j = 0; j < ov.length; j++) {
      var exp = str_(ov[j].expires_at);
      if (exp && exp < today) continue; // تجاوز منتهي
      if (str_(ov[j].effect) === 'deny') return false; // المنع يتقدم على المنح
      if (str_(ov[j].effect) === 'grant') allowed = true;
    }
    return allowed;
  }

  /** كل الأكواد الممنوحة للمستخدم (ترسل للواجهة لإخفاء العناصر — الفرض الفعلي في الخادم) */
  function listFor(user) {
    var catalog = DB.readAll('permissions');
    var out = [];
    for (var i = 0; i < catalog.length; i++) {
      if (has(user, catalog[i].code)) out.push(catalog[i].code);
    }
    return out;
  }

  return { has: has, listFor: listFor, roleOf: roleOf };
})();
