/* 星際戰機 - 小遊戲樂園
 *
 * 圖片來源 / 授權：
 * - 玩家戰機（藍/紅/綠）、Boss 飛碟：Kenney「Space Shooter Redux / Remastered」
 *   CC0（公眾領域，無需署名），https://kenney.nl/assets/space-shooter-remastered
 *   亦見 https://opengameart.org/content/space-shooter-redux
 *   檔案：assets/shooter/player-blue.png、player-red.png、player-green.png
 *   （Kenney playerShip1_blue/red/green.png）、boss.png（Kenney ufoRed.png）
 * - 敵機（普通/快速/坦克）、道具（W/R/S/H）：同樣 Kenney Space Shooter，CC0
 *   檔案：assets/shooter/enemy-normal.png（enemyRed2.png）、enemy-fast.png
 *   （enemyBlue1.png）、enemy-tank.png（enemyBlack3.png）、powerup-W.png
 *   （powerupRed_bolt.png）、powerup-R.png（powerupBlue_star.png）、
 *   powerup-S.png（powerupGreen_shield.png）、powerup-H.png（pill_red.png）
 *   下載自 https://cdn.jsdelivr.net/gh/kefik/kenney@HEAD/Shooter/
 * - 背景星雲：NASA / ESA Hubble 船底座星雲（Carina Nebula, heic0910e）
 *   https://esahubble.org/images/heic0910e/ ，檔案：assets/shooter/background.jpg
 *   圖片載入失敗時會自動改畫原本的幾何飛機 / 幾何 Boss / 星空畫布，遊戲不會壞掉。
 *
 * 玩法：波次制。Wave 1、2、3…敵機越來越多、越來越快；每 5 波出一隻 Boss。
 * 道具：W 武器升級、R 射速提升、S 護盾、H 補命。遊戲結束時只呼叫一次
 * ArcadeFeatures.recordScore('shooter', gameMode, score)，排行榜與 MQTT 由
 * mqtt-leaderboard.js 接手發佈。
 */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const scoreElement = document.getElementById('score');
const livesElement = document.getElementById('lives');
const timerElement = document.getElementById('timer');
const waveElement = document.getElementById('wave');
const weaponElement = document.getElementById('weapon');
const messageElement = document.getElementById('message');
const startButton = document.getElementById('start-button');
const modeSelect = document.getElementById('game-mode');
const difficultySelect = document.getElementById('difficulty');
const shipSelect = document.getElementById('ship-select');
const autofireToggle = document.getElementById('autofire-toggle');
const bossBar = document.getElementById('boss-bar');
const bossFill = document.getElementById('boss-fill');
const bossLabel = document.getElementById('boss-label');
const leaderboardList = document.getElementById('leaderboard-list');
const leaderboardMode = document.getElementById('leaderboard-mode');

const WIDTH = canvas.width;
const HEIGHT = canvas.height;
const keys = new Set();
const modeNames = { classic: '經典生存', time: '60 秒限時', hardcore: '一命挑戰' };
const difficultyMultipliers = { easy: 0.8, normal: 1, hard: 1.35 };
function diffMult() { return difficultyMultipliers[difficulty] || 1; }
const MAX_LIVES = 5;
const SHIP_KEY = 'shooter-ship';
const AUTOFIRE_KEY = 'shooter-autofire';

const SHIPS = {
  blue: { file: 'assets/shooter/player-blue.png', label: '藍色戰機', fallback: '#89b4fa' },
  red: { file: 'assets/shooter/player-red.png', label: '紅色戰機', fallback: '#f38ba8' },
  green: { file: 'assets/shooter/player-green.png', label: '綠色戰機', fallback: '#a6e3a1' }
};
const ENEMY_IMAGES = {
  normal: 'assets/shooter/enemy-normal.png',
  fast: 'assets/shooter/enemy-fast.png',
  tank: 'assets/shooter/enemy-tank.png'
};
const POWERUP_IMAGES = {
  W: 'assets/shooter/powerup-W.png',
  R: 'assets/shooter/powerup-R.png',
  S: 'assets/shooter/powerup-S.png',
  H: 'assets/shooter/powerup-H.png'
};
const POWERUPS = {
  W: { label: '武器升級', color: '#f9e2af' },
  R: { label: '射速提升', color: '#89b4fa' },
  S: { label: '護盾', color: '#a6e3a1' },
  H: { label: '補 1 命', color: '#f38ba8' }
};

/* ---------- 圖片（載入失敗就用幾何圖形備援） ---------- */
const images = {};
function loadImage(name, src) {
  const img = new Image();
  img.onload = () => {
    images[name] = img;
    // 開始前的畫布只在 script 底部 draw() 一次，那時圖片多半還沒載好，
    // 所以每張圖載好就重畫一次，預覽才會從備援三角形換成真正的圖片。
    // draw 是 function 宣告、player 在 script 底部才建立，onload 是非同步，
    // 執行時兩者都已存在；還是加 try 保護，running 時 gameLoop 本來就每幀畫。
    try { if (typeof draw === 'function') draw(); } catch (e) {}
  };
  img.onerror = () => { images[name] = null; };
  img.src = src;
}
Object.keys(SHIPS).forEach(key => loadImage('ship-' + key, SHIPS[key].file));
loadImage('boss', 'assets/shooter/boss.png');
loadImage('background', 'assets/shooter/background.jpg');
Object.keys(ENEMY_IMAGES).forEach(key => loadImage('enemy-' + key, ENEMY_IMAGES[key]));
Object.keys(POWERUP_IMAGES).forEach(key => loadImage('powerup-' + key, POWERUP_IMAGES[key]));
function shipImage() {
  const img = images['ship-' + currentShip];
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}
function bossImage() {
  const img = images.boss;
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}
function backgroundImage() {
  const img = images.background;
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}
function enemyImage(kind) {
  const img = images['enemy-' + kind];
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}
function powerupImage(kind) {
  const img = images['powerup-' + kind];
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}
/* Boss 畫圖半徑：畫圖寬度是 boss.size * 2.2，所以半寬是 boss.size * 1.1。
 * 移動夾取、子彈發射點、碰撞判定都要用同一個半徑，Boss 才不會跑出畫面。 */
function bossHalf() { return boss ? boss.size * 1.1 : 0; }

/* ---------- 星空（背景圖失敗時的備援，也是前景星星） ---------- */
const stars = Array.from({ length: 80 }, () => ({
  x: Math.random() * WIDTH,
  y: Math.random() * HEIGHT,
  size: Math.random() * 2 + 0.5,
  speed: Math.random() * 40 + 20
}));
let bgScroll = 0;

let player;
let bullets = [];
let enemyBullets = [];
let enemies = [];
let powerups = [];
let particles = [];
let boss = null;
let bossCount = 0;
let score = 0;
let lives = 3;
let gameMode = 'classic';
let difficulty = 'normal';
let currentShip = localStorage.getItem(SHIP_KEY) || 'blue';
if (!SHIPS[currentShip]) currentShip = 'blue';
let autofire = localStorage.getItem(AUTOFIRE_KEY) !== 'off';
let weaponLevel = 1;
let fireLevel = 1;
let shield = false;
let wave = 1;
let waveQueue = 0;
let waveBreak = 0;
let waveBanner = 0;
let elapsed = 0;
let running = false;
let paused = false;
let gameOver = false;
let spawnTimer = 0;
let shotTimer = 0;
let previousTime = 0;
let animationFrame = 0;
let pointerDown = false;
let pointerTarget = null;
let shipSkin = ArcadeFeatures.getSkin();

function refreshLeaderboard() {
  const selectedMode = modeSelect.value;
  leaderboardMode.textContent = `・${modeNames[selectedMode]}`;
  ArcadeFeatures.renderLeaderboard(leaderboardList, ArcadeFeatures.getScores('shooter', selectedMode));
}

function updateHUD() {
  scoreElement.textContent = score;
  livesElement.textContent = lives + (shield ? ' 🛡' : '');
  if (waveElement) waveElement.textContent = wave;
  if (weaponElement) weaponElement.textContent = `Lv.${weaponLevel}・射速${fireLevel}`;
  if (boss && bossFill && bossBar) {
    bossBar.style.display = 'block';
    bossFill.style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;
    if (bossLabel) bossLabel.textContent = `BOSS 第 ${bossCount} 隻`;
  } else if (bossBar) {
    bossBar.style.display = 'none';
  }
}

function startWave(n) {
  wave = n;
  waveBanner = 1.6;
  if (n % 5 === 0) {
    bossCount = n / 5;
    spawnBoss();
    waveQueue = 0;
    messageElement.textContent = `第 ${n} 波：Boss 出現！小心它的散射和瞄準射擊！`;
  } else {
    waveQueue = 6 + n * 2;
    messageElement.textContent = `第 ${n} 波開始！`;
  }
  updateHUD();
}

function spawnBoss() {
  const hpScale = difficulty === 'easy' ? 0.85 : difficulty === 'hard' ? 1.25 : 1;
  const hp = Math.round((70 + bossCount * 45) * hpScale);
  boss = {
    x: WIDTH / 2, y: 92, size: 68, hp, maxHp: hp,
    dir: 1, speed: 70 + bossCount * 12,
    scatterTimer: 1.2, aimedTimer: 2.2, flash: 0
  };
}

function enemyKindForWave() {
  const roll = Math.random();
  if (wave >= 3 && roll < 0.22) return 'tank';
  if (wave >= 2 && roll < 0.55) return 'fast';
  return 'normal';
}

function spawnEnemy() {
  const kind = enemyKindForWave();
  const mult = diffMult() * (gameMode === 'hardcore' ? 1.2 : 1);
  const base = { kind, drift: 0, shootTimer: 1 + Math.random(), flash: 0 };
  if (kind === 'fast') {
    Object.assign(base, {
      x: 30 + Math.random() * (WIDTH - 60), y: -24, size: 15, hp: 1,
      speed: (185 + Math.random() * 45 + wave * 4) * mult,
      vx: (Math.random() < 0.5 ? -1 : 1) * (60 + Math.random() * 50),
      score: 15, color: '#fab387'
    });
  } else if (kind === 'tank') {
    Object.assign(base, {
      x: 50 + Math.random() * (WIDTH - 100), y: -34, size: 30, hp: 4,
      speed: (55 + Math.random() * 15 + wave * 2) * mult,
      score: 30, color: '#cba6f7'
    });
  } else {
    Object.assign(base, {
      x: 30 + Math.random() * (WIDTH - 60), y: -26, size: 20, hp: 1,
      speed: (95 + Math.random() * 40 + wave * 5) * mult,
      drift: (Math.random() - 0.5) * 60,
      score: 10, color: '#f38ba8'
    });
  }
  enemies.push(base);
}

function resetGame() {
  gameMode = modeSelect.value;
  difficulty = difficultySelect.value;
  player = {
    x: WIDTH / 2, y: HEIGHT - 52, width: 60, height: 45, speed: 320, invuln: 0
  };
  bullets = [];
  enemyBullets = [];
  enemies = [];
  powerups = [];
  particles = [];
  boss = null;
  bossCount = 0;
  score = 0;
  lives = gameMode === 'hardcore' ? 1 : 3;
  weaponLevel = 1;
  fireLevel = 1;
  shield = false;
  elapsed = 0;
  spawnTimer = 0;
  shotTimer = 0;
  paused = false;
  gameOver = false;
  waveBreak = 0;
  modeSelect.disabled = true;
  difficultySelect.disabled = true;
  if (shipSelect) shipSelect.disabled = true;
  timerElement.textContent = gameMode === 'time' ? '60s' : '∞';
  startButton.textContent = '重新開始';
  running = true;
  previousTime = performance.now();
  cancelAnimationFrame(animationFrame);
  startWave(1);
  updateHUD();
  animationFrame = requestAnimationFrame(gameLoop);
}

function fireInterval() {
  return Math.max(0.09, 0.21 - (fireLevel - 1) * 0.03);
}

function fireBullets() {
  const y = player.y - player.height / 2;
  const mk = (dx, vx) => bullets.push({ x: player.x + dx, y, vx: vx || 0, vy: -480 });
  if (weaponLevel === 1) mk(0);
  else if (weaponLevel === 2) { mk(-9); mk(9); }
  else if (weaponLevel === 3) { mk(0); mk(-13, -70); mk(13, 70); }
  else { mk(-9); mk(9); mk(-18, -110); mk(18, 110); }
  ArcadeFeatures.playSound('shoot');
}

function addScore(points) {
  score += points;
  updateHUD();
}

function explode(x, y, color, count) {
  for (let i = 0; i < (count || 14); i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 40 + Math.random() * 140;
    particles.push({
      x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      life: 0.5 + Math.random() * 0.4, maxLife: 0.9, color, size: 2 + Math.random() * 3
    });
  }
}

function maybeDropPowerup(x, y, chance, forceKind) {
  if (forceKind) { dropPowerup(x, y, forceKind); return; }
  if (Math.random() < chance) {
    const kinds = ['W', 'R', 'S', 'H'];
    dropPowerup(x, y, kinds[Math.floor(Math.random() * kinds.length)]);
  }
}
function dropPowerup(x, y, kind) {
  powerups.push({ x, y, kind, vy: 75, sway: Math.random() * Math.PI * 2 });
}

function applyPowerup(kind) {
  if (kind === 'W') weaponLevel = Math.min(4, weaponLevel + 1);
  else if (kind === 'R') fireLevel = Math.min(5, fireLevel + 1);
  else if (kind === 'S') shield = true;
  else if (kind === 'H') lives = Math.min(MAX_LIVES, lives + 1);
  messageElement.textContent = `吃到道具 ${kind}：${POWERUPS[kind].label}！`;
  ArcadeFeatures.playSound('collect');
  updateHUD();
}

function hitPlayer() {
  if (player.invuln > 0) return;
  if (shield) {
    shield = false;
    player.invuln = 1.2;
    explode(player.x, player.y, '#a6e3a1', 10);
    messageElement.textContent = '護盾擋下了一次攻擊！';
    ArcadeFeatures.playSound('hit');
    updateHUD();
    return;
  }
  lives -= 1;
  weaponLevel = Math.max(1, weaponLevel - 1);
  player.invuln = 1.5;
  explode(player.x, player.y, '#f38ba8', 18);
  ArcadeFeatures.playSound('hit');
  updateHUD();
  if (lives <= 0) endGame();
}

function bossShootScatter() {
  for (let i = -2; i <= 2; i++) {
    enemyBullets.push({
      x: boss.x, y: boss.y + boss.size * 0.6,
      vx: i * 70, vy: 190 + bossCount * 12, size: 5
    });
  }
}
function bossShootAimed() {
  for (let i = -1; i <= 1; i++) {
    const dx = player.x - boss.x + i * 30;
    const dy = player.y - boss.y;
    const len = Math.hypot(dx, dy) || 1;
    const speed = 215 + bossCount * 12;
    enemyBullets.push({
      x: boss.x, y: boss.y + boss.size * 0.5,
      vx: (dx / len) * speed, vy: (dy / len) * speed, size: 5
    });
  }
}

function update(delta) {
  elapsed += delta;
  if (gameMode === 'time') {
    const remaining = Math.max(0, 60 - Math.floor(elapsed));
    timerElement.textContent = `${remaining}s`;
    if (remaining === 0) { endGame('時間到！'); return; }
  }
  if (waveBanner > 0) waveBanner -= delta;

  /* 移動：鍵盤上下左右 + 滑鼠拖動 */
  let dx = Number(keys.has('ArrowRight') || keys.has('KeyD')) -
    Number(keys.has('ArrowLeft') || keys.has('KeyA'));
  let dy = Number(keys.has('ArrowDown') || keys.has('KeyS')) -
    Number(keys.has('ArrowUp') || keys.has('KeyW'));
  if (pointerTarget && pointerDown) {
    const tx = pointerTarget.x - player.x;
    const ty = pointerTarget.y - player.y;
    const dist = Math.hypot(tx, ty);
    if (dist > 4) {
      player.x += (tx / dist) * player.speed * 1.25 * delta;
      player.y += (ty / dist) * player.speed * 1.25 * delta;
    }
  } else if (dx || dy) {
    const len = Math.hypot(dx, dy) || 1;
    player.x += (dx / len) * player.speed * delta;
    player.y += (dy / len) * player.speed * delta;
  }
  player.x = Math.max(player.width / 2, Math.min(WIDTH - player.width / 2, player.x));
  player.y = Math.max(player.height / 2, Math.min(HEIGHT - player.height / 2, player.y));
  if (player.invuln > 0) player.invuln -= delta;

  /* 射擊：自動射擊開關，或按住空白鍵 / 按住滑鼠 */
  shotTimer += delta;
  const firing = autofire || keys.has('Space') || pointerDown;
  if (firing && shotTimer >= fireInterval()) {
    fireBullets();
    shotTimer = 0;
  }

  /* 星空與背景捲動 */
  bgScroll += delta * 12;
  for (const star of stars) {
    star.y += star.speed * delta;
    if (star.y > HEIGHT) { star.y = 0; star.x = Math.random() * WIDTH; }
  }

  /* 波次：生怪，清空後過關獎勵、進下一波 */
  if (!boss) {
    if (waveQueue > 0) {
      spawnTimer += delta;
      const interval = Math.max(0.32, (0.9 - wave * 0.05) / diffMult());
      if (spawnTimer >= interval) { spawnEnemy(); waveQueue -= 1; spawnTimer = 0; }
    } else if (enemies.length === 0) {
      waveBreak += delta;
      if (waveBreak > 1.5) {
        const bonus = 50 * wave;
        addScore(bonus);
        ArcadeFeatures.playSound('clear');
        waveBreak = 0;
        startWave(wave + 1);
        messageElement.textContent = `第 ${wave - 1} 波完成！獎勵 +${bonus} 分`;
      }
    }
  }

  /* 子彈 */
  for (const bullet of bullets) { bullet.y += bullet.vy * delta; bullet.x += (bullet.vx || 0) * delta; }
  bullets = bullets.filter(b => b.y > -16 && b.x > -16 && b.x < WIDTH + 16);
  for (const bullet of enemyBullets) { bullet.x += bullet.vx * delta; bullet.y += bullet.vy * delta; }
  enemyBullets = enemyBullets.filter(b => b.y < HEIGHT + 16 && b.y > -16 && b.x > -16 && b.x < WIDTH + 16);

  /* 敵機移動 */
  for (const enemy of enemies) {
    enemy.y += enemy.speed * delta;
    if (enemy.kind === 'fast') {
      enemy.x += enemy.vx * delta;
      if (enemy.x < enemy.size * 1.2 || enemy.x > WIDTH - enemy.size * 1.2) enemy.vx *= -1;
    } else if (enemy.drift) {
      enemy.x += enemy.drift * delta;
      if (enemy.x < enemy.size * 1.2 || enemy.x > WIDTH - enemy.size * 1.2) enemy.drift *= -1;
    }
    if (enemy.flash > 0) enemy.flash -= delta;
    if (enemy.kind === 'tank') {
      enemy.shootTimer -= delta;
      if (enemy.shootTimer <= 0 && enemy.y > 0 && enemy.y < HEIGHT * 0.6) {
        const dx = player.x - enemy.x;
        const dy = player.y - enemy.y;
        const len = Math.hypot(dx, dy) || 1;
        enemyBullets.push({
          x: enemy.x, y: enemy.y + enemy.size * 0.5,
          vx: (dx / len) * 170, vy: (dy / len) * 170, size: 4
        });
        enemy.shootTimer = 1.7;
      }
    }
  }

  /* Boss 移動與攻擊：用畫圖半寬（size*1.1）直接夾回來，不要只靠翻轉方向，
   * 否則 Boss 中心走到邊界時，圖的一半已經出畫面了。 */
  if (boss) {
    const half = bossHalf();
    boss.x += boss.dir * boss.speed * delta;
    if (boss.x < half) { boss.x = half; boss.dir = 1; }
    else if (boss.x > WIDTH - half) { boss.x = WIDTH - half; boss.dir = -1; }
    boss.y = 92 + Math.sin(elapsed * 1.2) * 18;
    if (boss.flash > 0) boss.flash -= delta;
    boss.scatterTimer -= delta;
    boss.aimedTimer -= delta;
    if (boss.scatterTimer <= 0) { bossShootScatter(); boss.scatterTimer = Math.max(1.0, 1.9 - bossCount * 0.15); }
    if (boss.aimedTimer <= 0) { bossShootAimed(); boss.aimedTimer = Math.max(1.6, 2.6 - bossCount * 0.2); }
  }

  /* 道具掉落 */
  for (const p of powerups) {
    p.y += p.vy * delta;
    p.sway += delta * 3;
    p.x += Math.sin(p.sway) * 20 * delta;
  }
  powerups = powerups.filter(p => p.y < HEIGHT + 20);

  for (const p of particles) { p.x += p.vx * delta; p.y += p.vy * delta; p.life -= delta; }
  particles = particles.filter(p => p.life > 0);

  /* 玩家子彈打敵機 / Boss */
  for (const enemy of enemies) {
    for (const bullet of bullets) {
      if (bullet.destroyed || enemy.destroyed) continue;
      const dx = enemy.x - bullet.x;
      const dy = enemy.y - bullet.y;
      if (dx * dx + dy * dy < enemy.size * enemy.size) {
        bullet.destroyed = true;
        enemy.hp -= 1;
        enemy.flash = 0.12;
        if (enemy.hp <= 0) {
          enemy.destroyed = true;
          addScore(enemy.score);
          explode(enemy.x, enemy.y, enemy.color, 14);
          ArcadeFeatures.playSound('hit');
          maybeDropPowerup(enemy.x, enemy.y, enemy.kind === 'tank' ? 0.3 : 0.12);
        }
        break;
      }
    }
  }
  if (boss) {
    for (const bullet of bullets) {
      if (bullet.destroyed) continue;
      const dx = boss.x - bullet.x;
      const dy = boss.y - bullet.y;
      const half = bossHalf();
      if (dx * dx + dy * dy < half * half) {
        bullet.destroyed = true;
        boss.hp -= 1;
        boss.flash = 0.08;
        if (boss.hp <= 0) {
          const bonus = 500 + (bossCount - 1) * 250;
          addScore(bonus);
          explode(boss.x, boss.y, '#f38ba8', 40);
          explode(boss.x, boss.y, '#f9e2af', 24);
          ArcadeFeatures.playSound('clear');
          messageElement.textContent = `打倒 Boss！+${bonus} 分`;
          maybeDropPowerup(boss.x - 30, boss.y + 20, 1, 'W');
          maybeDropPowerup(boss.x + 30, boss.y + 20, 1, Math.random() < 0.5 ? 'H' : 'S');
          boss = null;
          updateHUD();
        }
        break;
      }
    }
  }
  bullets = bullets.filter(b => !b.destroyed);
  enemies = enemies.filter(e => !e.destroyed && e.y - e.size < HEIGHT + 40);

  /* 敵機撞玩家（飛出畫面不扣命） */
  for (const enemy of enemies) {
    if (enemy.destroyed) continue;
    const dx = enemy.x - player.x;
    const dy = enemy.y - player.y;
    if (dx * dx + dy * dy < (enemy.size + 18) * (enemy.size + 18) * 0.55) {
      enemy.destroyed = true;
      hitPlayer();
      if (!running) return;
    }
  }
  enemies = enemies.filter(e => !e.destroyed);

  /* 敵方子彈打玩家 */
  for (const bullet of enemyBullets) {
    if (bullet.destroyed) continue;
    const dx = bullet.x - player.x;
    const dy = bullet.y - player.y;
    if (dx * dx + dy * dy < (bullet.size + 16) * (bullet.size + 16)) {
      bullet.destroyed = true;
      hitPlayer();
      if (!running) return;
    }
  }
  enemyBullets = enemyBullets.filter(b => !b.destroyed);

  /* Boss 撞玩家 */
  if (boss) {
    const dx = boss.x - player.x;
    const dy = boss.y - player.y;
    if (dx * dx + dy * dy < (bossHalf() + 16) * (bossHalf() + 16)) {
      hitPlayer();
      if (!running) return;
    }
  }
  if (!running) return;

  /* 吃道具 */
  for (const p of powerups) {
    const dx = p.x - player.x;
    const dy = p.y - player.y;
    if (dx * dx + dy * dy < 32 * 32) {
      p.collected = true;
      applyPowerup(p.kind);
    }
  }
  powerups = powerups.filter(p => !p.collected);
}

function drawShipFallback(x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - h / 2);
  ctx.lineTo(x - w / 2, y + h / 2);
  ctx.lineTo(x - 7, y + h / 2 - 5);
  ctx.lineTo(x, y + 2);
  ctx.lineTo(x + 7, y + h / 2 - 5);
  ctx.lineTo(x + w / 2, y + h / 2);
  ctx.closePath();
  ctx.fill();
}

function drawEnemy(enemy) {
  const img = enemyImage(enemy.kind);
  /* 圖片寬 = size*2.4（坦克最大、快速最小），高按圖片比例；Kenney 敵機圖本來就朝下。 */
  const dw = enemy.size * 2.4;
  const dh = img ? dw * (img.naturalHeight / img.naturalWidth) : enemy.size * 2;
  if (img) {
    ctx.save();
    if (enemy.flash > 0) ctx.globalAlpha = 0.6;
    ctx.drawImage(img, enemy.x - dw / 2, enemy.y - dh / 2, dw, dh);
    ctx.restore();
  } else {
    ctx.fillStyle = enemy.flash > 0 ? '#ffffff' : enemy.color;
    if (enemy.kind === 'fast') {
      ctx.beginPath();
      ctx.moveTo(enemy.x, enemy.y + enemy.size);
      ctx.lineTo(enemy.x - enemy.size * 0.8, enemy.y - enemy.size);
      ctx.lineTo(enemy.x + enemy.size * 0.8, enemy.y - enemy.size);
      ctx.closePath();
      ctx.fill();
    } else if (enemy.kind === 'tank') {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 2;
        const px = enemy.x + Math.cos(a) * enemy.size;
        const py = enemy.y + Math.sin(a) * enemy.size;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#11111b';
      ctx.beginPath();
      ctx.arc(enemy.x, enemy.y, enemy.size * 0.35, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(enemy.x, enemy.y + enemy.size);
      ctx.lineTo(enemy.x - enemy.size, enemy.y - enemy.size * 0.6);
      ctx.lineTo(enemy.x - enemy.size * 0.45, enemy.y - enemy.size);
      ctx.lineTo(enemy.x + enemy.size * 0.45, enemy.y - enemy.size);
      ctx.lineTo(enemy.x + enemy.size, enemy.y - enemy.size * 0.6);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (enemy.hp > 1) {
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(enemy.x - enemy.size, enemy.y - dh / 2 - 8, enemy.size * 2, 4);
    ctx.fillStyle = '#a6e3a1';
    ctx.fillRect(enemy.x - enemy.size, enemy.y - dh / 2 - 8, enemy.size * 2 * (enemy.hp / 4), 4);
  }
}

function draw() {
  /* 背景：星雲圖（失敗時改畫深色 + 星星） */
  const bg = backgroundImage();
  if (bg) {
    const scale = Math.max(WIDTH / bg.naturalWidth, HEIGHT / bg.naturalHeight);
    const dw = bg.naturalWidth * scale;
    const dh = bg.naturalHeight * scale;
    const offset = bgScroll % 40;
    ctx.drawImage(bg, (WIDTH - dw) / 2, (HEIGHT - dh) / 2 - offset, dw, dh + 40);
    ctx.fillStyle = 'rgba(9, 11, 24, 0.45)';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  } else {
    ctx.fillStyle = '#090b18';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }
  ctx.fillStyle = '#cdd6f4';
  for (const star of stars) {
    ctx.globalAlpha = 0.35 + star.size * 0.2;
    ctx.fillRect(star.x, star.y, star.size, star.size);
  }
  ctx.globalAlpha = 1;

  for (const bullet of bullets) {
    ctx.fillStyle = shipSkin.accent;
    ctx.fillRect(bullet.x - 2, bullet.y - 9, 4, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(bullet.x - 1, bullet.y - 8, 2, 8);
  }
  for (const bullet of enemyBullets) {
    ctx.fillStyle = '#f38ba8';
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, bullet.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const enemy of enemies) drawEnemy(enemy);

  if (boss) {
    const img = bossImage();
    const size = boss.size * 2.2;
    if (img) {
      ctx.save();
      if (boss.flash > 0) ctx.globalAlpha = 0.6;
      ctx.drawImage(img, boss.x - size / 2, boss.y - size / 2, size, size);
      ctx.restore();
    } else {
      ctx.fillStyle = boss.flash > 0 ? '#ffffff' : '#f38ba8';
      ctx.beginPath();
      ctx.ellipse(boss.x, boss.y, boss.size, boss.size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#6d28a8';
      ctx.beginPath();
      ctx.arc(boss.x, boss.y - 6, boss.size * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  for (const p of powerups) {
    const info = POWERUPS[p.kind];
    const img = powerupImage(p.kind);
    if (img) {
      const size = 36;
      const h = size * (img.naturalHeight / img.naturalWidth);
      ctx.drawImage(img, p.x - size / 2, p.y - h / 2, size, h);
      /* 右下角小圓點 + 字母，讓玩家分得清是哪種道具 */
      ctx.fillStyle = 'rgba(17, 17, 27, 0.9)';
      ctx.beginPath();
      ctx.arc(p.x + 13, p.y + 13, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = info.color;
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.kind, p.x + 13, p.y + 14);
    } else {
      ctx.fillStyle = info.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#11111b';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#11111b';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.kind, p.x, p.y + 1);
    }
  }

  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (player) {
    const blink = player.invuln > 0 && Math.floor(performance.now() / 120) % 2 === 0;
    ctx.save();
    if (blink) ctx.globalAlpha = 0.35;
    const img = shipImage();
    if (img) {
      ctx.drawImage(img, player.x - player.width / 2, player.y - player.height / 2, player.width, player.height);
    } else {
      drawShipFallback(player.x, player.y, player.width, player.height, SHIPS[currentShip].fallback);
    }
    /* 引擎火焰 */
    ctx.fillStyle = '#f9e2af';
    const flame = 6 + Math.random() * 5;
    ctx.beginPath();
    ctx.moveTo(player.x - 4, player.y + player.height / 2);
    ctx.lineTo(player.x, player.y + player.height / 2 + flame);
    ctx.lineTo(player.x + 4, player.y + player.height / 2);
    ctx.closePath();
    ctx.fill();
    if (shield) {
      ctx.strokeStyle = '#a6e3a1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(player.x, player.y, 30, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (waveBanner > 0 && running) {
    ctx.fillStyle = 'rgba(249, 226, 175, 0.95)';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(boss ? `BOSS 戰！` : `第 ${wave} 波`, WIDTH / 2, HEIGHT / 2 - 40);
  }
  if (paused) {
    ctx.fillStyle = 'rgba(9, 11, 24, 0.6)';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = '#f9e2af';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('已暫停，按 P 繼續', WIDTH / 2, HEIGHT / 2);
  }
}

function gameLoop(time) {
  if (!running || paused) return;
  const delta = Math.min((time - previousTime) / 1000, 0.05);
  previousTime = time;
  update(delta);
  draw();
  if (running) animationFrame = requestAnimationFrame(gameLoop);
}

function endGame(reason = '任務結束！') {
  if (gameOver) return;
  gameOver = true;
  running = false;
  paused = false;
  cancelAnimationFrame(animationFrame);
  modeSelect.disabled = false;
  difficultySelect.disabled = false;
  if (shipSelect) shipSelect.disabled = false;
  ArcadeFeatures.renderLeaderboard(
    leaderboardList,
    ArcadeFeatures.recordScore('shooter', gameMode, score)
  );
  ArcadeFeatures.playSound('gameover');
  messageElement.textContent = `${reason} 本次得分：${score}`;
  startButton.textContent = '再玩一次';
  draw();
}

function togglePause() {
  if (!running) return;
  paused = !paused;
  if (paused) {
    cancelAnimationFrame(animationFrame);
    messageElement.textContent = '已暫停，按 P 繼續';
    draw();
  } else {
    messageElement.textContent = '';
    previousTime = performance.now();
    animationFrame = requestAnimationFrame(gameLoop);
  }
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * WIDTH,
    y: ((event.clientY - rect.top) / rect.height) * HEIGHT
  };
}

startButton.addEventListener('click', resetGame);
modeSelect.addEventListener('change', refreshLeaderboard);
ArcadeFeatures.bindSkin(document.getElementById('skin-select'), skin => {
  shipSkin = skin;
  draw();
});
ArcadeFeatures.bindSoundToggle(document.getElementById('sound-toggle'));
if (shipSelect) {
  shipSelect.value = currentShip;
  shipSelect.addEventListener('change', () => {
    currentShip = SHIPS[shipSelect.value] ? shipSelect.value : 'blue';
    localStorage.setItem(SHIP_KEY, currentShip);
    draw();
  });
}
if (autofireToggle) {
  autofireToggle.checked = autofire;
  autofireToggle.addEventListener('change', () => {
    autofire = autofireToggle.checked;
    localStorage.setItem(AUTOFIRE_KEY, autofire ? 'on' : 'off');
  });
}
refreshLeaderboard();
updateHUD();
document.addEventListener('keydown', event => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (event.code === 'KeyP') togglePause();
});
document.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => { keys.clear(); pointerDown = false; pointerTarget = null; });
canvas.addEventListener('pointerdown', event => {
  pointerDown = true;
  pointerTarget = canvasPoint(event);
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointerDown) pointerTarget = canvasPoint(event);
});
canvas.addEventListener('pointerup', () => { pointerDown = false; pointerTarget = null; });
canvas.addEventListener('pointercancel', () => { pointerDown = false; pointerTarget = null; });

player = { x: WIDTH / 2, y: HEIGHT - 52, width: 60, height: 45, speed: 320, invuln: 0 };
bullets = [];
enemies = [];
draw();
