// Shared renderer for the dashboard preview and the stream widget.
// Both receive the same spin data from the server and animate it against server time,
// so the widget and the dashboard stop on the same name.
(() => {
  const PALETTE = ['#0e2a47', '#d9ecff', '#b3192b', '#2b3440', '#4fa3ef', '#f3f5f8', '#173d33', '#7d8794'];
  const ease = (t) => 1 - Math.pow(1 - t, 4);
  const TAU = Math.PI * 2;

  function colorFor(i, n) {
    let c = i % PALETTE.length;
    if (i === n - 1 && n > 1 && c === 0) c = 3;
    return PALETTE[c];
  }

  function isLight(hex) {
    const v = parseInt(hex.slice(1), 16);
    const r = v >> 16, g = (v >> 8) & 255, b = v & 255;
    return 0.299 * r + 0.587 * g + 0.114 * b > 150;
  }

  function shade(hex, k) {
    const v = parseInt(hex.slice(1), 16);
    const f = (x) => Math.max(0, Math.min(255, Math.round(x * k)));
    return `rgb(${f(v >> 16)},${f((v >> 8) & 255)},${f(v & 255)})`;
  }

  function rng(seedStr) {
    let h = 1779033703;
    for (let i = 0; i < seedStr.length; i++) h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353), h = (h << 13) | (h >>> 19);
    return () => {
      h = (h + 0x6d2b79f5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  class RouletteView {
    constructor({ stage, list, result, onChipClick }) {
      this.stage = stage;
      this.list = list;
      this.result = result;
      this.onChipClick = onChipClick;
      this.state = null;
      this.offset = 0;
      this.kind = null;
      this.layoutKey = '';
      this.prevOut = new Set();
      this.shownResult = '';
      this.resultTimer = null;
      requestAnimationFrame(this.frame.bind(this));
    }

    now() { return Date.now() + this.offset; }

    update(state) {
      this.offset = state.serverNow - Date.now();
      this.state = state;
      this.renderList();
    }

    // ---------- participants ----------
    renderList() {
      if (!this.list) return;
      const { participants, winner } = this.state;
      const outNow = new Set(participants.filter((p) => p.out).map((p) => p.name));
      this.list.innerHTML = participants.map((p) => {
        const cls = ['chip'];
        if (p.out) cls.push('out');
        if (p.out && !this.prevOut.has(p.name)) cls.push('just-out');
        if (winner === p.name) cls.push('winner');
        return `<span class="${cls.join(' ')}" data-name="${esc(p.name)}"><span class="chip-name">${esc(p.name)}</span></span>`;
      }).join('');
      this.prevOut = outNow;
      if (this.onChipClick) {
        this.list.querySelectorAll('.chip').forEach((el) => {
          el.style.cursor = 'pointer';
          el.title = 'Нажми, чтобы выбить / вернуть';
          el.onclick = () => this.onChipClick(el.dataset.name);
        });
      }
    }

    // ---------- stage ----------
    current() {
      const s = this.state;
      if (s.spin) return { kind: s.spin.wheel, items: s.spin.items, spin: s.spin };
      return { kind: s.wheel, items: s.participants.filter((p) => !p.out).map((p) => p.name), spin: null };
    }

    buildStage(cur) {
      const key = `${cur.kind}|${cur.spin ? cur.spin.id : 'idle'}|${cur.items.join('\u0001')}`;
      if (key === this.layoutKey) return;
      this.layoutKey = key;
      this.kind = cur.kind;

      if (!cur.items.length) {
        this.stage.innerHTML = `<div class="empty-hint">${this.state.participants.length ? 'Все участники выбиты' : 'Добавь участников'}</div>`;
        this.canvas = null; this.tape = null;
        return;
      }

      if (cur.kind === 'wheel') {
        if (!this.canvas || !this.stage.contains(this.canvas)) {
          this.stage.innerHTML = '<div class="wheel-wrap"><div class="wheel-pointer"></div><canvas></canvas><div class="wheel-hub"></div></div>';
          this.canvas = this.stage.querySelector('canvas');
          this.tape = null;
        }
      } else {
        this.stage.innerHTML = '<div class="tape-wrap"><div class="tape"></div><div class="tape-marker"></div></div>';
        this.canvas = null;
        this.tapeWrap = this.stage.querySelector('.tape-wrap');
        this.tape = this.stage.querySelector('.tape');
        this.buildTape(cur);
      }
    }

    buildTape(cur) {
      const n = cur.items.length;
      const width = this.tapeWrap.clientWidth || 600;
      this.cardW = Math.max(110, Math.min(180, Math.round(width / 4.6)));
      this.tapeWrap.style.setProperty('--card-w', this.cardW + 'px');
      let seq;
      if (cur.spin) {
        const rand = rng(cur.spin.id);
        seq = Array.from({ length: 64 }, () => Math.floor(rand() * n));
        this.targetPos = 56;
        seq[this.targetPos] = cur.spin.targetIndex;
      } else {
        const count = Math.max(n, Math.ceil(width / (this.cardW + 10)) + 2);
        seq = Array.from({ length: count }, (_, i) => i % n);
        this.targetPos = null;
      }
      this.tape.innerHTML = seq.map((idx, i) => {
        const c = colorFor(idx, n);
        const fg = isLight(c) ? '#0b0d12' : '#f4f6f8';
        return `<div class="tape-card" data-i="${i}" style="--c1:${c};--c2:${shade(c, 0.6)};color:${fg}">${esc(cur.items[idx])}</div>`;
      }).join('');
      this.tapeCards = this.tape.children;
    }

    progress(spin) {
      if (!spin) return 0;
      return Math.max(0, Math.min(1, (this.now() - spin.startedAt) / spin.duration));
    }

    frame() {
      requestAnimationFrame(this.frame.bind(this));
      if (!this.state) return;
      const cur = this.current();
      this.buildStage(cur);
      const t = this.progress(cur.spin);
      const done = cur.spin && t >= 1;
      if (this.canvas) this.drawWheel(cur, t, done);
      if (this.tape) this.moveTape(cur, t, done);
      this.renderResult(cur, done);
    }

    drawWheel(cur, t, done) {
      const c = this.canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = Math.round(c.clientWidth * dpr);
      if (!size) return;
      if (c.width !== size) { c.width = size; c.height = size; }
      const ctx = c.getContext('2d');
      const n = cur.items.length;
      const seg = TAU / n;
      const R = size / 2;
      const r = R * 0.94;

      let rot = 0;
      if (cur.spin) {
        const final = cur.spin.turns * TAU - (cur.spin.targetIndex + cur.spin.offset) * seg;
        rot = final * ease(t);
      }

      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.translate(R, R);

      // outer ring
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.995, 0, TAU);
      ctx.fillStyle = '#0a0b0e';
      ctx.fill();
      ctx.lineWidth = R * 0.012;
      ctx.strokeStyle = '#3a4250';
      ctx.stroke();

      ctx.rotate(rot - Math.PI / 2);
      const fontPx = Math.max(9, Math.min(R * 0.085, (seg * r * 0.55)));
      for (let i = 0; i < n; i++) {
        const col = colorFor(i, n);
        const hit = done && i === cur.spin.targetIndex;
        const dim = hit && cur.spin.elimination;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, r, i * seg, (i + 1) * seg);
        ctx.closePath();
        const g = ctx.createRadialGradient(0, 0, r * 0.15, 0, 0, r);
        g.addColorStop(0, shade(col, 0.55));
        g.addColorStop(1, col);
        ctx.fillStyle = dim ? '#1a0507' : g;
        ctx.fill();
        if (n > 1) {
          ctx.lineWidth = Math.max(1, R * 0.006);
          ctx.strokeStyle = 'rgba(0,0,0,.55)';
          ctx.stroke();
        }
        if (hit) {
          ctx.lineWidth = R * 0.02;
          ctx.strokeStyle = dim ? '#ff2d3f' : '#ffd76a';
          ctx.stroke();
        }

        if (fontPx >= 9 && seg * r > 10) {
          ctx.save();
          ctx.rotate((i + 0.5) * seg);
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.font = `700 ${fontPx}px Manrope, "Segoe UI", system-ui, sans-serif`;
          ctx.fillStyle = dim ? '#6b2a30' : isLight(col) ? '#0b0d12' : '#f4f6f8';
          let label = cur.items[i];
          const maxW = r * 0.68;
          while (label.length > 2 && ctx.measureText(label).width > maxW) label = label.slice(0, -2) + '…';
          ctx.fillText(label, r * 0.9, 0);
          ctx.restore();
        }
      }
      ctx.restore();

      // lamps
      ctx.save();
      ctx.translate(R, R);
      const lamps = 24;
      const blink = Math.floor(this.now() / 400) % 2;
      for (let i = 0; i < lamps; i++) {
        const a = (i / lamps) * TAU;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * R * 0.97, Math.sin(a) * R * 0.97, R * 0.012, 0, TAU);
        ctx.fillStyle = (i + blink) % 2 ? '#e8f6ff' : '#5a6474';
        ctx.fill();
      }
      ctx.restore();
    }

    moveTape(cur, t, done) {
      if (!this.tapeCards) return;
      const step = this.cardW + 10;
      const center = this.tapeWrap.clientWidth / 2;
      let x = 0;
      if (cur.spin && this.targetPos != null) {
        const final = center - (10 + this.targetPos * step + cur.spin.offset * this.cardW);
        x = final * ease(t);
      } else {
        const total = this.tapeCards.length * step + 10;
        x = Math.min(0, (this.tapeWrap.clientWidth - total) / 2);
      }
      this.tape.style.transform = `translate3d(${x}px,0,0)`;
      if (done && this.targetPos != null) {
        const card = this.tapeCards[this.targetPos];
        if (card && !card.classList.contains('hit')) {
          card.classList.add('hit');
          if (cur.spin.elimination) card.classList.add('out');
        }
      }
    }

    renderResult(cur, done) {
      if (!this.result) return;
      const s = this.state;
      let key = '', html = '', cls = '';
      if (s.winner && (!cur.spin || done)) {
        key = 'win:' + s.winner + (cur.spin ? cur.spin.id : '');
        html = `<small>Победитель</small><b>${esc(s.winner)}</b>`;
        cls = 'win';
      } else if (done && cur.spin.elimination) {
        key = 'out:' + cur.spin.id;
        html = `<small>Выбывает</small><b>${esc(cur.spin.target)}</b>`;
        cls = 'out';
      }
      if (key === this.shownResult) return;
      this.shownResult = key;
      clearTimeout(this.resultTimer);
      if (!key) { this.result.className = 'result'; return; }
      this.result.innerHTML = html;
      this.result.className = `result ${cls} show`;
      if (cls === 'out') this.resultTimer = setTimeout(() => { this.result.className = 'result out'; }, 3500);
    }
  }

  window.RouletteView = RouletteView;
})();
