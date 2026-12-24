/* Nà Ná Na: đăng nhập + đồng bộ dữ liệu qua Firebase.
   Quyền thật sự do Security Rules trên Firebase quyết định; file này chỉ lo giao diện và đồng bộ. */
var V = 'https://www.gstatic.com/firebasejs/12.19.0/';

var CONFIG = {
  apiKey: 'AIzaSyCG1kxTstWSSZOYtARBdvEodn1qwoskpHc',
  authDomain: 'nanana-pos.firebaseapp.com',
  projectId: 'nanana-pos',
  storageBucket: 'nanana-pos.firebasestorage.app',
  messagingSenderId: '635530808552',
  appId: '1:635530808552:web:6bfee68085a1f0724f8d5d'
};
/* Phải trùng với danh sách trong Security Rules. */
var OWNERS = ['doankhanhhuyen6a7kb@gmail.com', 'hoangthephong06@gmail.com'];
var STAFF = 'quan@nanana.pos';

var POS = window.POS;
function $(id) { return document.getElementById(id); }
function say(msg) { $('gateMsg').textContent = msg || ''; }
function showForms(on) { $('gateForms').hidden = !on; }

function errText(e) {
  var c = (e && e.code) || '';
  if (/invalid-credential|wrong-password|user-not-found/.test(c)) return 'Sai mật khẩu quán.';
  if (/too-many-requests/.test(c)) return 'Thử sai nhiều lần quá, đợi vài phút rồi thử lại.';
  if (/network-request-failed/.test(c)) return 'Không có mạng. Đăng nhập lần đầu cần có mạng.';
  if (/popup-blocked/.test(c)) return 'Trình duyệt chặn cửa sổ Google. Cho phép pop-up rồi bấm lại.';
  if (/popup-closed|cancelled-popup/.test(c)) return 'Bạn đã đóng cửa sổ Google. Bấm lại nếu muốn đăng nhập.';
  if (/unauthorized-domain/.test(c)) return 'Địa chỉ web này chưa được thêm vào Authorized domains trên Firebase.';
  if (/operation-not-allowed/.test(c)) return 'Cách đăng nhập này chưa được bật trên Firebase.';
  return 'Không đăng nhập được (' + (c || 'lỗi không rõ') + ').';
}

start();

async function start() {
  var A, F, app, auth, db;
  try {
    var mods = await Promise.all([import(V + 'firebase-app.js'), import(V + 'firebase-auth.js'), import(V + 'firebase-firestore.js')]);
    A = mods[1]; F = mods[2];
    app = mods[0].initializeApp(CONFIG);
    auth = A.getAuth(app);
    db = F.initializeFirestore(app, {
      localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }),
      ignoreUndefinedProperties: true
    });
  } catch (e) {
    say('Không tải được phần đăng nhập. Kiểm tra mạng rồi tải lại trang.');
    $('retryBtn').hidden = false;
    $('retryBtn').onclick = function () { location.reload(); };
    return;
  }

  var role = null, unsubs = [], denied = '';

  function col(name) { return F.collection(db, 'shops', 'nanana', name); }
  function ref(name, id) { return F.doc(db, 'shops', 'nanana', name, String(id)); }

  /* ---------- trạng thái đồng bộ ---------- */
  var syncTick = 0;
  function markSync() {
    var el = $('syncState'), mine = ++syncTick;
    el.textContent = navigator.onLine ? 'Đang đồng bộ…' : 'Mất mạng: sẽ gửi sau';
    F.waitForPendingWrites(db).then(function () {
      if (mine === syncTick) el.textContent = navigator.onLine ? 'Đã đồng bộ' : 'Đang mất mạng';
    }, function () {});
  }
  window.addEventListener('online', markSync);
  window.addEventListener('offline', markSync);

  /* Không chờ máy chủ: mất mạng thì Firestore giữ lại và tự gửi sau. */
  function write(promise, failMsg) {
    promise.catch(function () { window.alert(failMsg); });
    markSync();
  }

  /* ---------- làm sạch dữ liệu đọc về ---------- */
  function n(v) { var x = Number(v); return isFinite(x) ? x : 0; }
  function s(v) { return v == null ? '' : String(v); }
  function okDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v); }
  function cleanOrder(d) {
    var o = d.data();
    if (!okDay(o.day) || !Array.isArray(o.lines)) return null;
    return {
      id: n(d.id), day: o.day, time: /^\d{2}:\d{2}$/.test(o.time) ? o.time : '00:00', seq: n(o.seq),
      lines: o.lines.map(function (l) { return { id: s(l && l.id), name: s(l && l.name), price: n(l && l.price), qty: n(l && l.qty) }; }),
      sub: n(o.sub), disc: n(o.disc), total: n(o.total), method: o.method === 'bank' ? 'bank' : 'cash',
      paid: n(o.paid), change: n(o.change), note: s(o.note)
    };
  }
  function rows(snap, clean) {
    var a = [];
    snap.forEach(function (d) { var x = clean(d); if (x && x.id) a.push(x); });
    return a.sort(function (x, y) { return x.id - y.id; });
  }

  /* ---------- nghe dữ liệu ---------- */
  function lost() { $('syncState').textContent = 'Lỗi đọc dữ liệu'; }
  function listen() {
    unsubs.push(F.onSnapshot(ref('config', 'menu'), { includeMetadataChanges: true }, function (snap) {
      if (snap.exists()) {
        var m = snap.data();
        if (Array.isArray(m.menu) && Array.isArray(m.ings)) POS.applyMenu(m.menu, m.ings);
      } else if (role === 'owner' && !snap.metadata.fromCache) {
        cloud.saveMenu(); /* lần đầu tiên: đưa thực đơn trên máy này lên */
      }
    }, lost));
    if (role !== 'owner') return;
    unsubs.push(F.onSnapshot(col('orders'), function (q) { POS.apply('orders', rows(q, cleanOrder)); }, lost));
    unsubs.push(F.onSnapshot(col('chi'), function (q) {
      POS.apply('chi', rows(q, function (d) { var c = d.data(); return okDay(c.day) ? { id: n(d.id), day: c.day, label: s(c.label), amt: n(c.amt), src: c.src === 'bank' ? 'bank' : 'cash' } : null; }));
    }, lost));
    unsubs.push(F.onSnapshot(col('hao'), function (q) {
      POS.apply('hao', rows(q, function (d) { var h = d.data(); return okDay(h.day) ? { id: n(d.id), day: h.day, i: s(h.i), q: n(h.q), why: s(h.why) } : null; }));
    }, lost));
    unsubs.push(F.onSnapshot(col('days'), function (q) {
      var map = {};
      q.forEach(function (d) { var x = d.data(); map[d.id] = { open: s(x.open), count: s(x.count) }; });
      POS.apply('days', map);
    }, lost));
  }
  function unlisten() { unsubs.forEach(function (u) { u(); }); unsubs = []; }

  /* ---------- ghi dữ liệu (app gọi qua window.cloud) ---------- */
  var cloud = {
    addOrder: function (o) {
      write(F.setDoc(ref('orders', o.id), o), 'Đơn #' + o.seq + ' CHƯA được lưu lên hệ thống. Báo chủ quán ngay.');
    },
    del: function (name, id) { write(F.deleteDoc(ref(name, id)), 'Chưa xóa được trên hệ thống.'); },
    put: function (name, id, data) { write(F.setDoc(ref(name, id), data), 'Chưa lưu được lên hệ thống.'); },
    saveMenu: function () {
      var st = POS.state();
      write(F.setDoc(ref('config', 'menu'), { menu: st.menu, ings: st.ings }), 'Chưa lưu được thực đơn lên hệ thống.');
    },
    /* Khôi phục từ bản sao lưu: thêm/ghi đè lên hệ thống, không xóa gì. */
    importAll: function (data) {
      var list = [];
      (data.orders || []).forEach(function (o) { if (o && o.id) list.push(['orders', o.id, o]); });
      (data.chi || []).forEach(function (c) { if (c && c.id) list.push(['chi', c.id, c]); });
      (data.hao || []).forEach(function (h) { if (h && h.id) list.push(['hao', h.id, h]); });
      Object.keys(data.days || {}).forEach(function (k) { if (okDay(k)) list.push(['days', k, data.days[k]]); });
      for (var i = 0; i < list.length; i += 400) {
        var b = F.writeBatch(db);
        list.slice(i, i + 400).forEach(function (x) { b.set(ref(x[0], x[1]), x[2]); });
        write(b.commit(), 'Một phần bản sao lưu chưa lên được hệ thống.');
      }
      cloud.saveMenu();
    }
  };

  /* ---------- đăng nhập / đăng xuất ---------- */
  A.onAuthStateChanged(auth, function (user) {
    unlisten();
    var email = user && user.email ? user.email.toLowerCase() : '';
    role = !user ? null : (user.emailVerified && OWNERS.indexOf(email) >= 0) ? 'owner' : email === STAFF ? 'staff' : null;
    if (!role) {
      window.cloud = null;
      POS.setRole(null);
      $('gate').hidden = false; showForms(true);
      if (user) { denied = email + ' không có quyền vào quán.'; A.signOut(auth); }
      say(denied);
      return;
    }
    denied = '';
    window.cloud = cloud;
    POS.setRole(role);
    $('gate').hidden = true; say(''); $('staffPw').value = '';
    listen(); markSync();
  });

  $('staffForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var pw = $('staffPw').value;
    if (!pw) return say('Nhập mật khẩu quán.');
    denied = ''; say('Đang đăng nhập…');
    A.signInWithEmailAndPassword(auth, STAFF, pw).catch(function (err) { say(errText(err)); });
  });

  $('googleBtn').addEventListener('click', function () {
    var p = new A.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    denied = ''; say('Đang mở Google…');
    A.signInWithPopup(auth, p).catch(function (err) { say(errText(err)); });
  });

  $('logoutBtn').addEventListener('click', async function () {
    if (!window.confirm('Đăng xuất khỏi máy này?')) return;
    var sent = await Promise.race([
      F.waitForPendingWrites(db).then(function () { return true; }),
      new Promise(function (r) { setTimeout(function () { r(false); }, 5000); })
    ]);
    if (!sent) return window.alert('Còn dữ liệu chưa gửi lên được. Bật mạng rồi đăng xuất, để không bị mất đơn.');
    unlisten();
    await A.signOut(auth);
    /* Xóa bản lưu trên máy để người dùng sau không xem được doanh thu. */
    try { await F.terminate(db); await F.clearIndexedDbPersistence(db); } catch (e) {}
    location.reload();
  });

  showForms(true);
}
