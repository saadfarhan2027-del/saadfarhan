/** ============================================================
 * auth.gs — الدخول بحساب Google (Google Identity Services)
 * التحقق من رمز الهوية (ID Token) عبر نقطة tokeninfo الرسمية، ثم إصدار جلسة موقّعة HMAC-SHA256.
 * المرجع: https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
 * الأسرار في Script Properties فقط (خارج ملفات البيانات).
 * ============================================================ */

var AUTH = (function () {
  function props_() { return PropertiesService.getScriptProperties(); }

  function secret_() {
    var s = props_().getProperty('SESSION_SECRET');
    if (!s) {
      s = uuid_() + uuid_() + uuid_();
      props_().setProperty('SESSION_SECRET', s);
    }
    return s;
  }

  function b64u_(data) {
    return Utilities.base64EncodeWebSafe(data).replace(/=+$/, '');
  }
  function hmac_(payload) {
    var sig = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, payload, secret_());
    return b64u_(sig);
  }

  /** إصدار جلسة موقعة لمدة CFG.SESSION_HOURS — التوقيع على نص body المرمّز نفسه */
  function issue(user) {
    var now = Date.now();
    var payload = JSON.stringify({
      uid: user.id, email: user.email, iat: now, exp: now + CFG.SESSION_HOURS * 3600 * 1000
    });
    var body = b64u_(payload);
    return { token: body + '.' + hmac_(body), exp: now + CFG.SESSION_HOURS * 3600 * 1000 };
  }

  /** التحقق من رمز الجلسة — يعيد الحمولة أو يرمي AUTH / AUTH_EXPIRED */
  function verifyToken(token) {
    var parts = str_(token).split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw err_('AUTH', 'جلسة غير صالحة');
    var expected = hmac_(parts[0]);
    if (expected !== parts[1]) throw err_('AUTH', 'جلسة غير صالحة (توقيع)');
    var b64 = parts[0];
    while (b64.length % 4 !== 0) b64 += '=';
    var payload = jsonParseSafe_(Utilities.newBlob(Utilities.base64DecodeWebSafe(b64)).getDataAsString(), null);
    if (!payload || !payload.uid) throw err_('AUTH', 'جلسة غير صالحة (حمولة)');
    if (!payload.exp || Number(payload.exp) < Date.now()) throw err_('AUTH_EXPIRED', 'انتهت صلاحية الجلسة — سجّل الدخول من جديد');
    return payload;
  }

  /**
   * الدخول: التحقق من ID Token الصادر من Google Identity Services في الواجهة.
   * 1) tokeninfo: aud يجب أن يساوي OAUTH_CLIENT_ID، والبريد موثق، وغير منتهٍ.
   * 2) البريد يجب أن يكون مستخدمًا نشطًا في النظام.
   * 3) أول دخول يربط google_sub بحساب المستخدم.
   */
  function login(idToken, deviceId) {
    var clientId = props_().getProperty('OAUTH_CLIENT_ID');
    if (!clientId) clientId = str_(SETTINGS.get('oauth_client_id', ''));
    if (!clientId) throw err_('CONFIG', 'لم يُضبط معرّف عميل OAuth. الطريقة الأسهل بلا أي كود: افتح تبويب settings في ملف Sheet وأضف صفًا جديدًا: المفتاح oauth_client_id والقيمة معرّفك المنتهي بـ apps.googleusercontent.com، ثم أعد الدخول فورًا. أو شغّل setOAuthClientId مع ورقة مفتوحة');
    if (!idToken) throw err_('AUTH', 'رمز الدخول مفقود');

    var resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
    if (resp.getResponseCode() !== 200) throw err_('AUTH', 'رمز الدخول غير صالح');
    var info = jsonParseSafe_(resp.getContentText(), null);
    if (!info || str_(info.aud) !== clientId) throw err_('AUTH', 'رمز الدخول غير موجّه لهذا التطبيق (aud)');
    if (str_(info.email_verified).toLowerCase() !== 'true') throw err_('AUTH', 'بريد غير موثق من Google');
    if (!info.exp || Number(info.exp) * 1000 < Date.now()) throw err_('AUTH_EXPIRED', 'رمز الدخول منتهٍ');
    if (!info.email) throw err_('AUTH', 'رمز بلا بريد إلكتروني');

    var hits = DB.find('users', function (u) {
      return str_(u.email).toLowerCase() === str_(info.email).toLowerCase() && truthy_(u.is_active);
    });
    if (!hits.length) throw err_('AUTH', 'هذا البريد غير مسجل في النظام — أضفه من شاشة المستخدمين أولًا');
    var user = hits[0];

    if (!str_(user.google_sub)) {
      DB.update('users', user.id, { google_sub: str_(info.sub) }, { user_id: user.id });
    }

    var session = issue(user);
    var role = DB.byId('roles', user.role_id);
    writeAudit_({ user_id: user.id, device_id: deviceId }, 'auth.login', 'users', user.id, null, { email: user.email }, '');

    return {
      token: session.token,
      expires_at: new Date(session.exp).toISOString(),
      user: {
        id: user.id, name: user.name, email: user.email,
        role: role ? str_(role.code) : '', role_name: role ? str_(role.name_ar) : ''
      },
      permissions: PERMS.listFor(user)
    };
  }

  /** بناء سياق الطلب من رمز الجلسة (يُستدعى في Router لكل عملية محمية) */
  function contextFromToken(token, deviceId) {
    var payload = verifyToken(token);
    var user = DB.byId('users', payload.uid);
    if (!user || !truthy_(user.is_active)) throw err_('AUTH', 'المستخدم غير موجود أو موقوف');
    return { user: user, user_id: user.id, device_id: str_(deviceId || ''), email: user.email };
  }

  return { login: login, contextFromToken: contextFromToken, verifyToken: verifyToken };
})();
