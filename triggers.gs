/** ============================================================
 * triggers.gs — مهام التشغيل اليومية (M7 عمليًا)
 * 1) جدولة يومية: فحص قبول 23:00 + نسخة احتياطية 23:30 + تذكير أسعار الصرف 07:00
 * 2) تذكير صباحي بالبريد إن غاب سعر اليوم لعملة مستخدمة
 * 3) ترحيل صريح لأسعار الأمس إلى اليوم (بديل اختياري للتذكير — مصدره مسجل بالتدقيق)
 * 4) تنظيف النسخ الاحتياطية القديمة (يحتفظ بآخر 30 افتراضيًا)
 * كلها واجهات رسمية: ScriptApp (Triggers) + MailApp + DriveApp.
 * ============================================================ */

var TRIGGER_FUNCS = ['runAcceptanceChecks', 'backupNow', 'fxMorningCheck'];

/** يشغَّل مرة واحدة (أو من القائمة) — ينشئ المهام اليومية الثلاث ويزيل التكرارات */
function setupM7Triggers() {
  removeM7Triggers();
  ScriptApp.newTrigger('runAcceptanceChecks').timeBased().atHour(23).everyDays(1).create();
  ScriptApp.newTrigger('backupNow').timeBased().atHour(23).everyDays(1).create();
  ScriptApp.newTrigger('fxMorningCheck').timeBased().atHour(7).everyDays(1).create();
  Logger.log('✅ المهام اليومية: فحص قبول 23:00 · نسخة احتياطية 23:30 · تذكير أسعار الصرف 07:00');
  return 'تم إنشاء 3 مهام يومية';
}

function removeM7Triggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (TRIGGER_FUNCS.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  return 'أُلغيت المهام القديمة';
}

/** 07:00 صباحًا: إن غاب سعر اليوم لعملة غير الأساس المستخدمة → بريد للمدير + تنبيه في النظام */
function fxMorningCheck() {
  var today = todayISO_();
  var base = SETTINGS.baseCurrency();
  var used = {};
  DB.find('currencies', function (c) { return truthy_(c.is_active) && str_(c.code) !== base; })
    .forEach(function (c) { used[str_(c.code)] = true; });
  var missing = [];
  Object.keys(used).forEach(function (ccy) {
    if (!FX.getRate(today, ccy)) missing.push(ccy);
  });
  if (!missing.length) return { ok: true, note: 'أسعار اليوم كاملة' };
  var owner = DB.readAll('users').filter(function (u) { return truthy_(u.is_active); })
    .map(function (u) { return str_(u.email); })[0] || '';
  var msg = 'تذكير: أدخل أسعار صرف اليوم ' + today + ' للعملات: ' + missing.join('، ')
    + ' — النظام يرفض مستندات هذه العملات حتى إدخال سعرها.';
  if (owner) MailApp.sendEmail(owner, 'حسابات المحل — أسعار صرف اليوم مطلوبة', msg);
  DB.insert('alerts', {
    id: uuid_(), created_at: nowISO_(), type: 'fx_missing', severity: 'high',
    entity_type: 'currencies', entity_id: missing.join(','),
    message_ar: msg, data: { missing: missing }, status: 'new', resolved_by: ''
  }, null);
  return { ok: false, missing: missing, emailed: owner };
}

/**
 * خيار اختياري بدل التذكير: يرحّل آخر سعر معروف (أو الأمس) إلى اليوم
 * — ترحيل صريح مصدره 'carry_forward' ومسجل في التدقيق، لا افتراض صامت.
 */
function fxCarryFromYesterday() {
  var today = todayISO_();
  var base = SETTINGS.baseCurrency();
  var out = [];
  DB.find('currencies', function (c) { return truthy_(c.is_active) && str_(c.code) !== base; })
    .forEach(function (c) {
      var ccy = str_(c.code);
      if (FX.getRate(today, ccy)) return; // سعر اليوم موجود — لا شيء
      var latest = FX.latestFor(ccy);
      if (!latest || str_(latest.date) === today) return;
      var ctx = { user_id: '' };
      var row = FX.setRate({
        date: today, currency_code: ccy, rate_to_base: num_(latest.rate_to_base),
        source: 'carry_forward', reason: 'ترحيل صريح لسعر ' + str_(latest.date) + ' إلى اليوم — راجعه وحدّثه إن تغيّر'
      }, ctx);
      out.push({ currency: ccy, rate: row.rate_to_base, from: latest.date });
    });
  if (out.length) writeAudit_({ user_id: '' }, 'fx.carry_forward', 'fx_rates', today, null, out, 'ترحيل صريح بمصدر معروف');
  return { carried: out };
}

/** نسخة احتياطية تُسجل هويتها لتنظيم التنظيف (تستدعى بالمجدول 23:30) */
function backupNow() {
  var name = CFG.APP + '-نسخة-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd_HH-mm');
  var file = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId());
  var copy = file.makeCopy(name);
  var ids = SETTINGS.get('backup_ids', []);
  ids.unshift(copy.getId());
  SETTINGS.set('backup_ids', ids, { user_id: '' }, 'نسخة احتياطية مجدولة/يدوية');
  Logger.log('✅ نسخة احتياطية: ' + name + ' (id: ' + copy.getId() + ')');
  DB.insert('audit_log', {
    id: uuid_(), ts: nowISO_(), user_id: '', device_id: '', action: 'system.backup',
    entity: 'system', entity_id: copy.getId(), before: null, after: { name: name }, reason: ''
  }, null);
  return copy.getId();
}

/** تنظيف النسخ الأقدم من العدد المسموح (افتراضي 30) — يرسلها لسلة المحذوفات لا حذف نهائي */
function pruneBackups(keep) {
  var keepN = num_(keep) || 30;
  var ids = SETTINGS.get('backup_ids', []);
  var trashed = [];
  while (ids.length > keepN) {
    var oldId = ids.pop();
    try {
      DriveApp.getFileById(str_(oldId)).setTrashed(true);
      trashed.push(oldId);
    } catch (e) { /* نسخة حُذفت يدويًا — تجاوز */ }
  }
  SETTINGS.set('backup_ids', ids, { user_id: '' }, 'تنظيف النسخ القديمة');
  return { kept: ids.length, trashed: trashed.length };
}

function pruneBackupsMenu() {
  var r = pruneBackups(30);
  Logger.log('✅ أُبقيت آخر ' + r.kept + ' نسخة وأُرسلت ' + r.trashed + ' للسلة');
  return r;
}
