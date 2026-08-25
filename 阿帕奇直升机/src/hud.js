// DOM HUD：状态条 / 波次横幅 / 飘字 / 伤害红屏 / 开始与结算界面
export class Hud {
  constructor(projectFn) {
    this.project = projectFn; // (worldPos) => {x,y} 屏幕坐标（px）
    this.el = {
      hpbar: document.getElementById('hpbar'),
      hptext: document.getElementById('hptext'),
      cannon: document.getElementById('cannon'),
      bomb: document.getElementById('bomb'),
      score: document.getElementById('score'),
      combo: document.getElementById('combo'),
      lives: document.getElementById('lives'),
      wave: document.getElementById('wave'),
      toast: document.getElementById('toast'),
      pops: document.getElementById('pops'),
      vignette: document.getElementById('vignette'),
      menu: document.getElementById('menu'),
      gameover: document.getElementById('gameover'),
      finalScore: document.getElementById('finalScore'),
      finalStats: document.getElementById('finalStats'),
      pause: document.getElementById('pause'),
    };
    this.pops = [];
    this._toastTimer = 0;
  }

  setStats(s) {
    const pct = Math.max(0, s.hp / s.maxHp);
    this.el.hpbar.style.width = (pct * 100) + '%';
    this.el.hpbar.style.background = pct > 0.5 ? '#7dbd5a' : pct > 0.25 ? '#e0a33c' : '#d84a3a';
    this.el.hptext.textContent = Math.ceil(s.hp) + '/' + s.maxHp;
    this.el.cannon.textContent = s.cannon;
    this.el.bomb.textContent = s.bomb;
    this.el.score.textContent = s.score.toLocaleString();
    this.el.lives.textContent = '♥'.repeat(s.lives);
    this.el.wave.textContent = '波次 ' + s.wave;
    if (s.combo > 1) {
      this.el.combo.style.display = 'block';
      this.el.combo.textContent = `连击 ${s.combo}  ·  得分 x${s.comboMult}`;
    } else {
      this.el.combo.style.display = 'none';
    }
  }

  showWave(n) {
    const el = document.getElementById('wavebanner');
    el.textContent = `—— 第 ${n} 波 ——`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  toast(msg) {
    const el = this.el.toast;
    el.textContent = msg;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  // 世界坐标飘字
  scorePop(worldPos, text, big) {
    const el = document.createElement('div');
    el.className = 'pop' + (big ? ' big' : '');
    el.textContent = text;
    this.el.pops.appendChild(el);
    this.pops.push({ pos: worldPos, text, el, life: 1.15, max: 1.15 });
  }

  flashDamage() {
    const el = this.el.vignette;
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
  }

  showMenu() { this.el.menu.style.display = 'flex'; this.el.gameover.style.display = 'none'; this.el.pause.style.display = 'none'; }
  hideMenu() { this.el.menu.style.display = 'none'; }
  showPause() { this.el.pause.style.display = 'flex'; }
  hidePause() { this.el.pause.style.display = 'none'; }
  hideGameOver() { this.el.gameover.style.display = 'none'; }

  showGameOver(score, kills, wave) {
    this.el.finalScore.textContent = score.toLocaleString();
    this.el.finalStats.textContent = `击毁 ${kills} 个目标 · 挺进第 ${wave} 波`;
    this.el.gameover.style.display = 'flex';
  }

  update(dt) {
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.el.remove();
        this.pops.splice(i, 1);
        continue;
      }
      const sp = this.project(p.pos);
      if (!sp) continue;
      const t = 1 - p.life / p.max;
      p.el.style.transform = `translate(-50%,-50%) translateY(${-t * 44}px)`;
      p.el.style.opacity = String(p.life / p.max);
      p.el.style.left = sp.x + 'px';
      p.el.style.top = sp.y + 'px';
    }
  }
}
