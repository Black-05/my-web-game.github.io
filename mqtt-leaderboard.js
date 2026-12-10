/* 小遊戲樂園：即時 Top 5 排行榜
 * 2026 南華大學「遊戲持久化排行榜實戰」
 *
 * 架構（PDF 規格）：
 *   MQTT（匯流排 Bus）：負責即時廣播與傳遞
 *   持久化儲存（Memory）：localStorage + MQTT retained 訊息，負責落盤保留與排名統計
 *   Broker：mqtt.ridgerealm.com，網頁前端走 wss:// (443)
 *   帳號：userX / 密碼 userX（X 是每個人的帳號，例如 user18）
 *   權限：僅可寫入 AIOT/userX/#，可讀取 AIOT/#
 *
 * 主題設計：
 *   發佈分數（自己）：AIOT/<user>/<game>/<mode>/score   （retain=true，只保留個人最高分）
 *   發佈名字（自己）：AIOT/<user>/profile/name   （retain=true，只保留最新名字）
 *   訂閱：AIOT/#
 *   同一個帳號不管換幾次名字，排行榜一律顯示最新名字：名字會另外發佈到
 *   profile 主題，各台瀏覽器收到後就把該帳號所有分數的名字都換成最新名字。
 *   訊息內容：{"user":"user18","player":"侑青","game":"snake","mode":"classic","score":120,"date":"..."}
 *
 * 取名規則（回答使用者的問題）：
 *   每個人第一次玩時，先在排行榜上方的設定區輸入自己的帳號 userXX
 *   和顯示名稱（例如：侑青）。名字存在「自己的瀏覽器」localStorage，
 *   發佈分數時會把名字一起送出去，排行榜就會顯示那個名字。
 *   沒取名字的人，排行榜就顯示他的帳號 userXX。
 *   程式裡不會寫死任何一個人的帳號或名字，所以共用同一份網頁也沒問題。
 */
(function () {
  'use strict';

  var BROKER_URL = 'wss://mqtt.ridgerealm.com:443/mqtt';
  var SUB_TOPIC = 'AIOT/#';
  var CACHE_KEY = 'arcade-class-scores-v1';
  var USER_KEY = 'arcade-mqtt-user';
  var NAME_KEY = 'arcade-player-name';
  var BEST_KEY = 'arcade-published-best-v1';
  var NAMES_KEY = 'arcade-player-names-v1';
  var FALLBACK_CDN = 'https://cdn.jsdelivr.net/npm/mqtt@5.10.3/dist/mqtt.min.js';

  var client = null;
  var connected = false;
  var connecting = false;
  var scores = {}; // key: user|game|mode -> {user, player, game, mode, score, date}
  var names = {}; // key: user -> {player, date}，只留最新名字

  var GAME_NAMES = { tetris: '俄羅斯方塊', shooter: '星際戰機', snake: '貪食蛇' };

  function $(id) { return document.getElementById(id); }

  function loadJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var value = JSON.parse(raw);
      return value == null ? fallback : value;
    } catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  function getUser() { return (localStorage.getItem(USER_KEY) || '').trim().toLowerCase(); }
  function getPlayer() { return (localStorage.getItem(NAME_KEY) || '').trim(); }
  function displayName(rec) {
    var latest = names[rec.user];
    if (latest && latest.player) return latest.player;
    return (rec.player && rec.player.trim()) || rec.user || '訪客';
  }
  // 同一個帳號換名字時，一律改成最新名字：更新名字表，並把該帳號
  // 已經存著的所有分數紀錄都換成最新名字（分數不變，只換名字）。
  function updateName(user, player, date) {
    if (!user || !player) return false;
    player = String(player).slice(0, 20);
    date = date || new Date().toISOString();
    var old = names[user];
    if (old && String(old.date) >= String(date) && old.player === player) return false;
    if (old && String(old.date) > String(date)) return false;
    names[user] = { player: player, date: date };
    saveJSON(NAMES_KEY, names);
    var changed = false;
    Object.keys(scores).forEach(function (key) {
      if (scores[key].user === user && scores[key].player !== player) {
        scores[key].player = player;
        changed = true;
      }
    });
    if (changed) saveCache();
    return true;
  }
  function loadNames() {
    names = {};
    var saved = loadJSON(NAMES_KEY, {});
    Object.keys(saved).forEach(function (user) {
      var n = saved[user];
      if (n && n.player) names[user] = { player: String(n.player).slice(0, 20), date: n.date || '' };
    });
  }

  function getGame() {
    var path = (location.pathname || '').toLowerCase();
    if (path.indexOf('tetris') !== -1) return 'tetris';
    if (path.indexOf('shooter') !== -1) return 'shooter';
    if (path.indexOf('snake') !== -1) return 'snake';
    return null; // 首頁：顯示最新動態，不分遊戲
  }
  function getMode() {
    var select = $('game-mode');
    if (select && select.value) return select.value;
    return getGame() === 'tetris' ? 'battle' : 'classic';
  }
  function getModeLabel() {
    var select = $('game-mode');
    if (select && select.options && select.selectedIndex >= 0) {
      return select.options[select.selectedIndex].textContent;
    }
    return '';
  }

  function scoreKey(rec) { return rec.user + '|' + rec.game + '|' + rec.mode; }

  function loadCache() {
    scores = {};
    loadNames();
    var cached = loadJSON(CACHE_KEY, {});
    Object.keys(cached).forEach(function (key) {
      var rec = cached[key];
      if (rec && rec.user && rec.game && rec.mode && Number.isFinite(rec.score)) {
        scores[key] = rec;
      }
    });
    // 舊快取裡同一個帳號可能存著不同時間的名字（例如 meow、meow1、meow123），
    // 載入時先從所有紀錄裡找出每個帳號最新日期的名字，再全部換成那個名字。
    // 注意：要先把名字/日期快照下來再算，不能邊算邊改 scores，
    // 不然第一筆名字會先蓋掉後面幾筆，最新名字就被洗掉了。
    var latestByUser = {};
    Object.keys(scores).forEach(function (key) {
      var rec = scores[key];
      if (!rec.player) return;
      var cur = latestByUser[rec.user];
      if (!cur || String(rec.date) > String(cur.date)) {
        latestByUser[rec.user] = { player: String(rec.player).slice(0, 20), date: rec.date || '' };
      }
    });
    Object.keys(latestByUser).forEach(function (user) {
      var latest = latestByUser[user];
      names[user] = latest;
      Object.keys(scores).forEach(function (key) {
        if (scores[key].user === user) scores[key].player = latest.player;
      });
    });
    saveJSON(NAMES_KEY, names);
    saveCache();
  }
  function saveCache() { saveJSON(CACHE_KEY, scores); }

  function addScore(rec) {
    if (!rec || !rec.user || !rec.game || !rec.mode) return;
    rec.score = Number(rec.score);
    if (!Number.isFinite(rec.score) || rec.score <= 0) return;
    if (!rec.date) rec.date = new Date().toISOString();
    rec.player = (rec.player || '').toString().slice(0, 20);
    // 先更新名字：就算這次分數沒有破自己的最高分，名字也要換成最新的
    updateName(rec.user, rec.player, rec.date);
    rec.player = displayName(rec);
    var key = scoreKey(rec);
    var old = scores[key];
    // 每人每遊戲每模式只留最高分，避免後來打比較低的分數把最高分蓋掉
    if (old && old.score >= rec.score) {
      if (old.player !== rec.player) { old.player = rec.player; saveCache(); }
      render();
      return;
    }
    scores[key] = rec;
    saveCache();
    render();
  }

  function top5(game, mode) {
    return Object.keys(scores)
      .map(function (k) { return scores[k]; })
      .filter(function (r) { return r.game === game && r.mode === mode; })
      .sort(function (a, b) { return b.score - a.score || String(a.date).localeCompare(String(b.date)); })
      .slice(0, 5);
  }
  function recentAll() {
    return Object.keys(scores)
      .map(function (k) { return scores[k]; })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })
      .slice(0, 5);
  }

  /* ---------- 畫面 ---------- */
  function injectStyles() {
    if ($('class-board-style')) return;
    var style = document.createElement('style');
    style.id = 'class-board-style';
    style.textContent = [
      '.class-board{margin-top:20px;padding:16px;border:1px solid #45475a;border-radius:16px;background:#1e1e2e;color:#cdd6f4}',
      '.class-board h2{margin:0 0 6px;color:#89b4fa;font-size:16px}',
      '.class-board h2 span{color:#a6adc8;font-size:12px;font-weight:400}',
      '.class-board ol{display:grid;gap:6px;margin:10px 0 0;padding:0;list-style:none}',
      '.class-board li{display:grid;grid-template-columns:30px 1fr auto auto;gap:8px;align-items:center;padding:8px 10px;border-radius:6px;background:#11111b;color:#a6adc8;font-size:13px}',
      '.class-board li strong{color:#f9e2af}',
      '.class-board li .class-player{color:#cdd6f4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.class-board li.me{background:#2a2a44;outline:1px solid #89b4fa}',
      '.class-board li time{color:#7f849c;font-size:11px}',
      '.class-board .leaderboard-empty{display:block;color:#7f849c;text-align:center}',
      '.mqtt-status{margin:4px 0 0;font-size:12px;color:#a6adc8}',
      '.mqtt-status .dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#7f849c;margin-right:6px}',
      '.mqtt-status.on .dot{background:#a6e3a1}.mqtt-status.off .dot{background:#f38ba8}',
      '.mqtt-note{margin:8px 0 0;color:#7f849c;font-size:12px;line-height:1.6}',
      '.mqtt-setup{margin-top:12px;padding:12px;border:1px dashed #45475a;border-radius:10px;background:#181825}',
      '.mqtt-setup.needs-setup{border-color:#fab387;background:#2a2118}',
      '.mqtt-setup strong{display:block;margin-bottom:8px;color:#f9e2af;font-size:14px}',
      '.mqtt-setup label{display:block;margin:8px 0 4px;color:#a6adc8;font-size:12px}',
      '.mqtt-setup input{width:100%;padding:8px 10px;border:1px solid #45475a;border-radius:7px;background:#11111b;color:#cdd6f4;font:inherit}',
      '.mqtt-setup button{margin-top:10px;padding:9px 16px;border:0;border-radius:8px;background:#89b4fa;color:#11111b;font:inherit;font-weight:800;cursor:pointer}',
      '.mqtt-setup button:hover{filter:brightness(1.12)}',
      '.mqtt-setup .setup-hint{margin:8px 0 0;color:#7f849c;font-size:12px;line-height:1.6}',
      '.mqtt-setup .setup-msg{min-height:18px;margin:8px 0 0;color:#a6e3a1;font-size:12px}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function renderList(listEl, records, game) {
    if (!listEl) return;
    listEl.replaceChildren();
    if (!records.length) {
      var empty = document.createElement('li');
      empty.className = 'leaderboard-empty';
      empty.textContent = getUser()
        ? '還沒有分數，玩一場遊戲，你的分數就會即時出現在這裡。'
        : '先在下面設定帳號和名字，連上線後就能看到的即時分數。';
      listEl.append(empty);
      return;
    }
    var me = getUser();
    records.forEach(function (rec, index) {
      var item = document.createElement('li');
      if (rec.user === me) item.className = 'me';
      var place = document.createElement('span');
      place.textContent = (index + 1) + '.';
      var player = document.createElement('span');
      player.className = 'class-player';
      player.textContent = displayName(rec) + (game ? '' : ' · ' + (GAME_NAMES[rec.game] || rec.game));
      var score = document.createElement('strong');
      score.textContent = Number(rec.score).toLocaleString();
      var date = document.createElement('time');
      try { date.textContent = new Date(rec.date).toLocaleDateString(); } catch (e) { date.textContent = ''; }
      item.append(place, player, score, date);
      listEl.append(item);
    });
  }

  function render() {
    var list = $('class-leaderboard-list');
    if (!list) return;
    var game = getGame();
    var modeLabel = $('class-leaderboard-mode');
    if (game) {
      if (modeLabel) modeLabel.textContent = '・' + getModeLabel();
      renderList(list, top5(game, getMode()), game);
    } else {
      if (modeLabel) modeLabel.textContent = '・最新 5 筆';
      renderList(list, recentAll(), null);
    }
    updateStatus();
  }

  function updateStatus() {
    var el = $('mqtt-status');
    if (!el) return;
    var user = getUser();
    if (!user) {
      el.className = 'mqtt-status off';
      el.innerHTML = '';
      var dot = document.createElement('span'); dot.className = 'dot';
      el.append(dot, document.createTextNode('尚未設定帳號，現在只看得到本機快取的分數'));
      return;
    }
    el.className = 'mqtt-status ' + (connected ? 'on' : 'off');
    el.innerHTML = '';
    var dot2 = document.createElement('span'); dot2.className = 'dot';
    el.append(dot2, document.createTextNode(
      connected
        ? '已連線 mqtt.ridgerealm.com（' + user + '）· 收到新分數會即時更新'
        : '連線中 / 離線（' + user + '）· 先顯示上次收到的快取分數'
    ));
  }

  function buildUI() {
    injectStyles();
    if ($('class-leaderboard-list')) return;

    var game = getGame();
    var section = document.createElement('section');
    section.className = 'class-board';
    section.setAttribute('aria-labelledby', 'class-leaderboard-title');

    var title = document.createElement('h2');
    title.id = 'class-leaderboard-title';
    title.textContent = game ? '即時 Top 5 ' : '最新分數 ';
    var modeSpan = document.createElement('span');
    modeSpan.id = 'class-leaderboard-mode';
    title.append(modeSpan);
    section.append(title);

    var status = document.createElement('p');
    status.id = 'mqtt-status';
    status.className = 'mqtt-status off';
    section.append(status);

    var list = document.createElement('ol');
    list.id = 'class-leaderboard-list';
    section.append(list);

    var note = document.createElement('p');
    note.className = 'mqtt-note';
    note.textContent = '經 MQTT 即時同步（mqtt.ridgerealm.com），按 F5 或換裝置也看得到；每人每種模式只取最高分。';
    section.append(note);

    // 取名 / 帳號設定：每個人第一次玩先在這裡取名字
    var setup = document.createElement('div');
    setup.className = 'mqtt-setup' + (getUser() ? '' : ' needs-setup');
    setup.id = 'mqtt-setup';
    var setupTitle = document.createElement('strong');
    setupTitle.textContent = getUser()
      ? '你是 ' + getUser() + (getPlayer() ? '（' + getPlayer() + '）' : '') + ' · 想改名字或帳號在這裡改'
      : '第一次玩？先取名字';
    setup.append(setupTitle);

    var userLabel = document.createElement('label');
    userLabel.textContent = '帳號（例如 user18）';
    var userInput = document.createElement('input');
    userInput.id = 'mqtt-user-input';
    userInput.type = 'text';
    userInput.placeholder = 'user18';
    userInput.value = getUser();
    userInput.autocomplete = 'off';
    setup.append(userLabel, userInput);

    var nameLabel = document.createElement('label');
    nameLabel.textContent = '顯示名稱（會出現在排行榜上）';
    var nameInput = document.createElement('input');
    nameInput.id = 'mqtt-player-input';
    nameInput.type = 'text';
    nameInput.placeholder = '例如：侑青';
    nameInput.maxLength = 20;
    nameInput.value = getPlayer();
    nameInput.autocomplete = 'off';
    setup.append(nameLabel, nameInput);

    var saveBtn = document.createElement('button');
    saveBtn.id = 'mqtt-save-btn';
    saveBtn.type = 'button';
    saveBtn.textContent = '儲存並連線';
    setup.append(saveBtn);

    var msg = document.createElement('p');
    msg.id = 'mqtt-setup-msg';
    msg.className = 'setup-msg';
    setup.append(msg);

    var hint = document.createElement('p');
    hint.className = 'setup-hint';
    hint.textContent = '每個人用自己的 userXX 登入，名字可以自取；沒取名字就顯示帳號。帳號和名字只存在你自己的瀏覽器，不會寫進 GitHub。密碼跟帳號相同，由程式自動帶入，不用另外輸入。';
    setup.append(hint);

    saveBtn.addEventListener('click', function () {
      var user = userInput.value.trim().toLowerCase();
      var player = nameInput.value.trim();
      if (!/^user\d+$/i.test(user)) {
        msg.textContent = '帳號格式不對，請輸入像 user18 這樣的帳號。';
        userInput.focus();
        return;
      }
      localStorage.setItem(USER_KEY, user);
      localStorage.setItem(NAME_KEY, player);
      updateName(user, player || user, new Date().toISOString());
      msg.textContent = '已儲存，正在用 ' + user + ' 連線…';
      setup.classList.remove('needs-setup');
      setupTitle.textContent = '你是 ' + user + (player ? '（' + player + '）' : '') + ' · 想改名字或帳號在這裡改';
      disconnect();
      connect();
      render();
      // 改名字後馬上把最新名字發佈出去，其他人的排行榜也會跟著換
      setTimeout(function () { publishProfile(); }, 500);
    });

    section.append(setup);

    // 遊戲頁：插在本機排行榜前面；首頁：插在遊戲卡片後面
    var localSection = document.querySelector('.arcade-leaderboard, .scoreboard');
    if (localSection && localSection.parentNode) {
      localSection.parentNode.insertBefore(section, localSection);
    } else {
      var grid = document.querySelector('.game-grid');
      if (grid && grid.parentNode) grid.parentNode.insertBefore(section, grid.nextSibling);
      else document.body.append(section);
    }

    var modeSelect = $('game-mode');
    if (modeSelect) modeSelect.addEventListener('change', render);
  }

  /* ---------- MQTT ---------- */
  function loadMqttLib() {
    if (window.mqtt) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = FALLBACK_CDN;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('MQTT 套件載入失敗')); };
      document.head.appendChild(script);
    });
  }

  function disconnect() {
    if (client) {
      try { client.end(true); } catch (e) {}
      client = null;
    }
    connected = false;
    connecting = false;
  }

  function connect() {
    var user = getUser();
    if (!user) { updateStatus(); return; }
    if (connecting || connected) return;
    connecting = true;
    updateStatus();

    loadMqttLib().then(function () {
      if (!window.mqtt) throw new Error('MQTT 套件未載入');
      disconnect();
      connecting = true;
      client = window.mqtt.connect(BROKER_URL, {
        username: user,
        password: user, // PDF 規格：密碼跟帳號相同
        clientId: 'arcade-' + user + '-' + Math.random().toString(36).slice(2, 8),
        clean: true,
        reconnectPeriod: 5000,
        connectTimeout: 10000,
        keepalive: 30
      });
      client.on('connect', function () {
        connected = true;
        connecting = false;
        client.subscribe(SUB_TOPIC, { qos: 1 }, function (err) {
          if (err) console.warn('訂閱失敗：', err);
        });
        updateStatus();
        publishProfile();
      });
      client.on('message', function (topic, payload) {
        try {
          var parts = String(topic).split('/');
          // AIOT/<user>/profile/name：最新名字，收到就把該帳號全部換成這個名字
          if (parts.length === 4 && parts[0] === 'AIOT' && parts[2] === 'profile' && parts[3] === 'name') {
            var prof = JSON.parse(payload.toString());
            if (prof && prof.player) {
              if (updateName(String(parts[1]).toLowerCase(), prof.player, prof.date)) render();
            }
            return;
          }
          // AIOT/<user>/<game>/<mode>/score
          if (parts.length !== 5 || parts[0] !== 'AIOT' || parts[4] !== 'score') return;
          var data = JSON.parse(payload.toString());
          if (!data || typeof data.score === 'undefined') return;
          addScore({
            user: String(parts[1]).toLowerCase(),
            player: data.player || parts[1],
            game: String(parts[2]),
            mode: String(parts[3]),
            score: Number(data.score),
            date: data.date || new Date().toISOString()
          });
        } catch (e) {}
      });
      client.on('reconnect', function () { connected = false; updateStatus(); });
      client.on('close', function () { connected = false; updateStatus(); });
      client.on('offline', function () { connected = false; updateStatus(); });
      client.on('error', function (err) {
        console.warn('MQTT 連線錯誤：', err && err.message ? err.message : err);
        connected = false;
        updateStatus();
      });
    }).catch(function (err) {
      console.warn(err);
      connecting = false;
      var status = $('mqtt-status');
      if (status) status.textContent = 'MQTT 套件載入失敗，現在只顯示本機排行榜。';
    });
  }

  function publishProfile() {
    var user = getUser();
    var player = getPlayer();
    if (!user || !player) return;
    if (!client || !connected) return;
    try {
      client.publish('AIOT/' + user + '/profile/name',
        JSON.stringify({ user: user, player: player, date: new Date().toISOString() }),
        { qos: 1, retain: true });
    } catch (e) { console.warn('發佈名字失敗：', e); }
  }

  function publishScore(game, mode, score) {
    var user = getUser();
    if (!user) return; // 還沒設定帳號：只存本機，不發佈
    score = Number(score);
    if (!Number.isFinite(score) || score <= 0) return;
    var best = loadJSON(BEST_KEY, {});
    var key = user + '|' + game + '|' + mode;
    if (best[key] && best[key] >= score) return; // 不是個人最高分就不發佈，保留最高分
    best[key] = score;
    saveJSON(BEST_KEY, best);

    var rec = {
      user: user,
      player: getPlayer() || user,
      game: game,
      mode: mode,
      score: score,
      date: new Date().toISOString()
    };
    // 先寫進本機快取，馬上看得到；再經 MQTT 廣播給
    addScore(rec);
    if (client && connected) {
      try {
        client.publish('AIOT/' + user + '/' + game + '/' + mode + '/score',
          JSON.stringify(rec), { qos: 1, retain: true });
      } catch (e) { console.warn('發佈分數失敗：', e); }
      publishProfile();
    }
  }

  /* ---------- 接上原本的本機排行榜 ---------- */
  function wrapRecordScore() {
    if (!window.ArcadeFeatures || !window.ArcadeFeatures.recordScore) return;
    if (window.ArcadeFeatures.recordScore.__mqttWrapped) return;
    var original = window.ArcadeFeatures.recordScore;
    var wrapped = function (game, mode, score) {
      var result = original(game, mode, score);
      try { publishScore(game, mode, score); } catch (e) {}
      render();
      return result;
    };
    wrapped.__mqttWrapped = true;
    window.ArcadeFeatures.recordScore = wrapped;
  }

  function init() {
    loadCache();
    buildUI();
    wrapRecordScore();
    render();
    connect();
  }

  window.ArcadeMQTT = {
    publishScore: publishScore,
    top5: top5,
    recentAll: recentAll,
    connect: connect,
    getUser: getUser,
    getPlayer: getPlayer,
    updateName: updateName,
    publishProfile: publishProfile
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
