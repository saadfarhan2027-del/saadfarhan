/** ============================================================
 * users.gs — المستخدمون والأدوار والصلاحيات والتجاوزات الفردية
 * الدخول بحساب Google فقط — لا كلمات مرور في النظام.
 * ============================================================ */

var USERS = (function () {

  function mask_(u) {
    var role = DB.byId('roles', u.role_id);
    return {
      id: u.id, email: u.email, name: u.name,
      role_id: u.role_id, role: role ? str_(role.code) : '', role_name: role ? str_(role.name_ar) : '',
      is_active: truthy_(u.is_active), google_sub_masked: str_(u.google_sub) ? 'ربط Google ✓' : 'لم يربط بعد',
      created_at: u.created_at
    };
  }

  function list() {
    var rows = DB.readAll('users').slice();
    rows.sort(function (a, b) { return str_(a.email).localeCompare(str_(b.email)); });
    return rows.map(mask_);
  }

  function create(p, ctx) {
    var email = str_(p.email).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw err_('VALIDATION', 'بريد إلكتروني غير صالح');
    var dupe = DB.find('users', function (u) { return str_(u.email).toLowerCase() === email; });
    if (dupe.length) throw err_('VALIDATION', 'البريد مسجل مسبقًا');
    var role = DB.byId('roles', str_(p.role_id));
    if (!role) throw err_('VALIDATION', 'الدور غير موجود');
    var row = {
      id: uuid_(), email: email, google_sub: '', name: str_(p.name || email),
      role_id: role.id, is_active: truthy_(p.is_active === undefined ? true : p.is_active),
      default_shift: '', created_at: nowISO_()
    };
    DB.insert('users', row, ctx);
    writeAudit_(ctx, 'users.create', 'users', row.id, null, { email: email, role: role.code }, str_(p.reason || ''));
    return mask_(row);
  }

  function update(id, patch, ctx) {
    var u = DB.byId('users', id);
    if (!u) throw err_('NOT_FOUND', 'مستخدم غير موجود');
    var before = { name: u.name, role_id: u.role_id, is_active: truthy_(u.is_active) };
    var after = {};
    if (patch.name !== undefined) after.name = str_(patch.name);
    if (patch.role_id !== undefined) {
      var role = DB.byId('roles', str_(patch.role_id));
      if (!role) throw err_('VALIDATION', 'الدور غير موجود');
      after.role_id = role.id;
    }
    if (patch.is_active !== undefined) after.is_active = truthy_(patch.is_active);
    DB.update('users', id, after, ctx);
    writeAudit_(ctx, 'users.update', 'users', id, before, after, str_(patch.reason || ''));
    return mask_(DB.byId('users', id));
  }

  function rolesList() {
    var roles = DB.readAll('roles').map(function (r) {
      var count = DB.find('users', function (u) { return str_(u.role_id) === str_(r.id); }).length;
      return { id: r.id, code: r.code, name_ar: r.name_ar, is_system: truthy_(r.is_system), users: count };
    });
    return roles;
  }

  function rolePermissions(roleId) {
    var role = DB.byId('roles', roleId);
    if (!role) throw err_('NOT_FOUND', 'دور غير موجود');
    if (str_(role.code) === 'admin') {
      return { role_id: role.id, code: role.code, permissions: DB.readAll('permissions').map(function (p) { return str_(p.code); }), is_admin: true };
    }
    var codes = DB.find('role_permissions', function (r) {
      return str_(r.role_id) === str_(roleId) && truthy_(r.allowed);
    }).map(function (r) { return str_(r.permission_code); });
    return { role_id: role.id, code: role.code, permissions: codes, is_admin: false };
  }

  /** حفظ صلاحيات دور: upsert لكل كود في الفهرس (بلا حذف صفوف) */
  function setRolePermissions(p, ctx) {
    var role = DB.byId('roles', str_(p.role_id));
    if (!role) throw err_('NOT_FOUND', 'دور غير موجود');
    if (str_(role.code) === 'admin') throw err_('VALIDATION', 'صلاحيات المدير كاملة بالتصميم ولا تُعدل');
    var codes = (p.permissions || []).map(function (c) { return str_(c); });
    var catalog = DB.readAll('permissions');
    catalog.forEach(function (pc) {
      var code = str_(pc.code);
      DB.upsert('role_permissions',
        function (r) { return str_(r.role_id) === str_(role.id) && str_(r.permission_code) === code; },
        { id: uuid_(), role_id: role.id, permission_code: code, allowed: codes.indexOf(code) >= 0 },
        ctx
      );
    });
    writeAudit_(ctx, 'roles.set_permissions', 'roles', role.id, null, { permissions: codes }, str_(p.reason || ''));
    return rolePermissions(role.id);
  }

  function catalog() { return DB.readAll('permissions'); }

  /* ————— التجاوزات الفردية ————— */
  function overridesList(p) {
    var uid = str_(p.user_id);
    return DB.find('user_permission_overrides', function (r) {
      return !uid || str_(r.user_id) === uid;
    }).map(function (r) {
      var u = DB.byId('users', r.user_id);
      return {
        id: r.id, user_id: r.user_id, user: u ? u.email : str_(r.user_id),
        permission_code: r.permission_code, effect: r.effect,
        granted_by: r.granted_by, expires_at: r.expires_at, reason: r.reason
      };
    });
  }

  function overrideSet(p, ctx) {
    var u = DB.byId('users', str_(p.user_id));
    if (!u) throw err_('NOT_FOUND', 'مستخدم غير موجود');
    var code = str_(p.permission_code);
    var known = DB.find('permissions', function (x) { return str_(x.code) === code; });
    if (!known.length) throw err_('VALIDATION', 'صلاحية غير معروفة: ' + code);
    var effect = str_(p.effect);
    if (effect !== 'grant' && effect !== 'deny') throw err_('VALIDATION', 'التأثير يجب أن يكون grant أو deny');
    if (!str_(p.reason)) throw err_('VALIDATION', 'سبب التجاوز إلزامي');
    var expires = str_(p.expires_at);
    if (expires && !isValidDateStr_(expires)) throw err_('VALIDATION', 'تاريخ انتهاء غير صالح');
    var before = DB.find('user_permission_overrides', function (r) {
      return str_(r.user_id) === str_(u.id) && str_(r.permission_code) === code;
    });
    var row = DB.upsert('user_permission_overrides',
      function (r) { return str_(r.user_id) === str_(u.id) && str_(r.permission_code) === code; },
      {
        id: uuid_(), user_id: u.id, permission_code: code, effect: effect,
        granted_by: ctx.user_id, expires_at: expires, reason: str_(p.reason), created_at: nowISO_()
      }, ctx);
    writeAudit_(ctx, 'users.override_set', 'users', u.id,
      before.length ? { permission: code, effect: before[0].effect } : null,
      { permission: code, effect: effect, expires_at: expires }, str_(p.reason));
    return row;
  }

  return {
    list: list, create: create, update: update,
    rolesList: rolesList, rolePermissions: rolePermissions, setRolePermissions: setRolePermissions,
    catalog: catalog, overridesList: overridesList, overrideSet: overrideSet
  };
})();
