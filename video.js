// Renders the whole draw onto one 1080x1920 canvas and records it with MediaRecorder,
// so the result is a ready vertical video for TikTok.
(() => {
  const W = 1080, H = 1920, TAU = Math.PI * 2;
  const PALETTE = ['#0e2a47', '#d9ecff', '#b3192b', '#2b3440', '#4fa3ef', '#f3f5f8', '#173d33', '#7d8794'];
  const FONT = 'Manrope, "Segoe UI", system-ui, sans-serif';
  const ease = (t) => 1 - Math.pow(1 - t, 4);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function randomInt(max) {
    const b = new Uint32Array(1);
    crypto.getRandomValues(b);
    return b[0] % max;
  }
  const isLight = (hex) => {
    const v = parseInt(hex.slice(1), 16);
    return 0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255) > 150;
  };
  const shade = (hex, k) => {
    const v = parseInt(hex.slice(1), 16);
    const f = (x) => Math.round(x * k);
    return `rgb(${f(v >> 16)},${f((v >> 8) & 255)},${f(v & 255)})`;
  };
  const colorFor = (i, n) => {
    let c = i % PALETTE.length;
    if (i === n - 1 && n > 1 && c === 0) c = 3;
    return PALETTE[c];
  };

  class VideoDraw {
    constructor(canvas) {
      this.c = canvas;
      this.c.width = W;
      this.c.height = H;
      this.ctx = canvas.getContext('2d');
      this.flakes = Array.from({ length: 260 }, () => this.flake(true));
      this.reset([], '', '');
      this.last = performance.now();
      requestAnimationFrame(this.frame.bind(this));
    }

    flake(anywhere) {
      const r = Math.random() * 3.2 + 1;
      return { x: Math.random() * W, y: anywhere ? Math.random() * H : -8, r, vy: r * 0.45 + Math.random() * 0.6, sway: Math.random() * TAU, ss: 0.005 + Math.random() * 0.012, a: 0.3 + Math.random() * 0.6 };
    }

    reset(names, title, prize) {
      this.people = names.map((name) => ({ name, out: false }));
      this.title = title;
      this.prize = prize;
      this.items = names.slice();
      this.rot = 0;
      this.anim = null;
      this.banner = null;
      this.winner = null;
      this.hit = -1;
    }

    // Spins to a random alive name; resolves with it once the wheel stops.
    spin(duration) {
      const n = this.items.length;
      const target = randomInt(n);
      const offset = 0.2 + randomInt(600) / 1000;
      const seg = TAU / n;
      const from = this.rot;
      const base = from + (5 + randomInt(3)) * TAU;
      const want = -(target + offset) * seg;
      const to = base + ((((want - base) % TAU) + TAU) % TAU);
      this.hit = -1;
      this.banner = null;
      return new Promise((resolve) => {
        this.anim = { from, to, start: performance.now(), duration, done: () => { this.hit = target; resolve(this.items[target]); } };
      });
    }

    knockOut(name) {
      this.people.find((p) => p.name === name).out = true;
      this.items = this.items.filter((x) => x !== name);
      this.hit = -1;
    }

    frame(now) {
      requestAnimationFrame(this.frame.bind(this));
      const dt = Math.min(3, (now - this.last) / 16.67);
      this.last = now;
      if (this.anim) {
        const t = Math.min(1, (now - this.anim.start) / this.anim.duration);
        this.rot = this.anim.from + (this.anim.to - this.anim.from) * ease(t);
        if (t >= 1) { const a = this.anim; this.anim = null; a.done(); }
      }
      this.draw(now, dt);
    }

    draw(now, dt) {
      const ctx = this.ctx;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);

      // snow (behind everything; the wheel is opaque, so no snow lands on it)
      ctx.fillStyle = '#fff';
      for (const f of this.flakes) {
        f.sway += f.ss * dt;
        f.y += f.vy * dt;
        f.x += Math.sin(f.sway) * 0.5 * dt;
        if (f.y > H + 8) Object.assign(f, this.flake(false));
        ctx.globalAlpha = f.a;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // title
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(200,235,255,.45)';
      ctx.shadowBlur = 30;
      ctx.fillStyle = '#fff';
      ctx.font = `800 84px ${FONT}`;
      ctx.letterSpacing = '14px';
      ctx.fillText(this.title.toUpperCase(), W / 2, 170);
      ctx.letterSpacing = '0px';
      ctx.shadowBlur = 0;
      if (this.prize) {
        ctx.fillStyle = '#9aa3b2';
        ctx.font = `600 44px ${FONT}`;
        ctx.fillText(this.prize, W / 2, 255);
      }

      this.drawWheel(now);
      this.drawNames();
      if (this.banner) this.drawBanner();
    }

    drawWheel(now) {
      const ctx = this.ctx;
      const cx = W / 2, cy = 790, R = 440, r = R * 0.94;
      const n = this.items.length;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = 'rgba(170,220,255,.18)';
      ctx.shadowBlur = 60;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fillStyle = '#0a0b0e';
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#3a4250';
      ctx.stroke();

      if (n) {
        const seg = TAU / n;
        ctx.save();
        ctx.rotate(this.rot - Math.PI / 2);
        const fontPx = Math.max(16, Math.min(46, seg * r * 0.5));
        for (let i = 0; i < n; i++) {
          const col = colorFor(i, n);
          const hit = i === this.hit;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, r, i * seg, (i + 1) * seg);
          ctx.closePath();
          const g = ctx.createRadialGradient(0, 0, r * 0.15, 0, 0, r);
          g.addColorStop(0, shade(col, 0.55));
          g.addColorStop(1, col);
          ctx.fillStyle = g;
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(0,0,0,.55)';
          ctx.stroke();
          if (hit) {
            ctx.lineWidth = 10;
            ctx.strokeStyle = this.banner && this.banner.kind === 'out' ? '#ff2d3f' : '#ffd76a';
            ctx.stroke();
          }
          ctx.save();
          ctx.rotate((i + 0.5) * seg);
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.font = `700 ${fontPx}px ${FONT}`;
          ctx.fillStyle = isLight(col) ? '#0b0d12' : '#f4f6f8';
          let label = this.items[i];
          while (label.length > 2 && ctx.measureText(label).width > r * 0.68) label = label.slice(0, -2) + '…';
          ctx.fillText(label, r * 0.9, 0);
          ctx.restore();
        }
        ctx.restore();
      }

      const blink = Math.floor(now / 400) % 2;
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * TAU;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * R * 0.97, Math.sin(a) * R * 0.97, 6, 0, TAU);
        ctx.fillStyle = (i + blink) % 2 ? '#e8f6ff' : '#5a6474';
        ctx.fill();
      }

      const hub = ctx.createRadialGradient(-20, -24, 4, 0, 0, 64);
      hub.addColorStop(0, '#fff');
      hub.addColorStop(0.45, '#b8c7d4');
      hub.addColorStop(1, '#3a4450');
      ctx.beginPath();
      ctx.arc(0, 0, 62, 0, TAU);
      ctx.fillStyle = hub;
      ctx.fill();
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#000';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-40, -R - 18);
      ctx.lineTo(40, -R - 18);
      ctx.lineTo(0, -R + 62);
      ctx.closePath();
      ctx.fillStyle = '#ff2d3f';
      ctx.shadowColor = 'rgba(255,45,63,.7)';
      ctx.shadowBlur = 24;
      ctx.fill();
      ctx.restore();
    }

    drawNames() {
      const ctx = this.ctx;
      const top = 1330, bottom = 1860, maxW = W - 100, gapX = 0.9;
      let size = 76, rows;
      for (; size >= 22; size -= 2) {
        ctx.font = `800 ${size}px ${FONT}`;
        rows = [[]];
        let w = 0;
        for (const p of this.people) {
          const pw = ctx.measureText(p.name).width;
          const add = (rows[rows.length - 1].length ? size * gapX : 0) + pw;
          if (w + add > maxW && rows[rows.length - 1].length) { rows.push([]); w = 0; }
          const row = rows[rows.length - 1];
          w += (row.length ? size * gapX : 0) + pw;
          row.push({ p, pw });
        }
        if (rows.length * size * 1.3 <= bottom - top) break;
      }
      const lh = size * 1.3;
      let y = top + (bottom - top - rows.length * lh) / 2 + lh / 2;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const row of rows) {
        const rowW = row.reduce((s, x) => s + x.pw, 0) + size * gapX * (row.length - 1);
        let x = (W - rowW) / 2;
        for (const { p, pw } of row) {
          const win = this.winner === p.name;
          ctx.shadowColor = win ? 'rgba(255,215,106,.8)' : 'rgba(200,235,255,.35)';
          ctx.shadowBlur = p.out ? 0 : win ? 30 : 16;
          ctx.fillStyle = p.out ? '#3b3d42' : win ? '#ffd76a' : '#fff';
          ctx.fillText(p.name, x, y);
          ctx.shadowBlur = 0;
          if (p.out) {
            const cx = x + pw / 2, s = size * 0.42;
            ctx.strokeStyle = '#ff2d3f';
            ctx.lineWidth = Math.max(4, size * 0.13);
            ctx.lineCap = 'round';
            ctx.shadowColor = 'rgba(255,45,63,.8)';
            ctx.shadowBlur = 10;
            ctx.beginPath();
            ctx.moveTo(cx - s, y - s); ctx.lineTo(cx + s, y + s);
            ctx.moveTo(cx + s, y - s); ctx.lineTo(cx - s, y + s);
            ctx.stroke();
            ctx.shadowBlur = 0;
          }
          x += pw + size * gapX;
        }
        y += lh;
      }
    }

    drawBanner() {
      const ctx = this.ctx;
      const { kind, name } = this.banner;
      const win = kind === 'win';
      const w = 820, h = win ? 220 : 170, x = (W - w) / 2, y = win ? 680 : 1180;
      ctx.save();
      if (win) {
        ctx.fillStyle = 'rgba(0,0,0,.55)';
        ctx.fillRect(0, 0, W, H);
      }
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 28);
      ctx.fillStyle = 'rgba(5,6,8,.93)';
      ctx.shadowColor = win ? 'rgba(255,215,106,.5)' : 'rgba(0,0,0,.6)';
      ctx.shadowBlur = win ? 80 : 30;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 3;
      ctx.strokeStyle = win ? '#ffd76a' : '#2d3038';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8a8d96';
      ctx.font = `600 34px ${FONT}`;
      ctx.letterSpacing = '8px';
      ctx.fillText(win ? 'ПОБЕДИТЕЛЬ' : 'ВЫБЫВАЕТ', W / 2, y + (win ? 58 : 50));
      ctx.letterSpacing = '0px';
      let size = win ? 96 : 72;
      ctx.font = `800 ${size}px ${FONT}`;
      while (ctx.measureText(name).width > w - 60 && size > 30) { size -= 4; ctx.font = `800 ${size}px ${FONT}`; }
      ctx.fillStyle = win ? '#ffd76a' : '#ff2d3f';
      ctx.fillText(name, W / 2, y + (win ? 142 : 112));
      ctx.restore();
    }

    // Plays the whole draw. elimination: knock out one per spin until one is left.
    async play({ elimination, onStep = () => {} }) {
      await sleep(1500);
      if (!elimination) {
        const name = await this.spin(8000);
        this.winner = name;
        this.banner = { kind: 'win', name };
        onStep(name);
        await sleep(4000);
        return name;
      }
      while (this.items.length > 1) {
        const many = this.items.length > 8;
        const name = await this.spin(many ? 3800 : 5500);
        this.banner = { kind: 'out', name };
        onStep(name);
        await sleep(many ? 1200 : 1700);
        this.knockOut(name);
        this.banner = null;
      }
      this.winner = this.items[0];
      this.banner = { kind: 'win', name: this.winner };
      onStep(this.winner);
      await sleep(4500);
      return this.winner;
    }
  }

  function pickMime() {
    const list = ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }

  // Records `run()` and resolves with a Blob of the video.
  async function record(canvas, run) {
    const mime = pickMime();
    if (!mime) throw new Error('Этот браузер не умеет записывать видео — открой в Chrome');
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise((r) => { rec.onstop = r; });
    rec.start(500);
    await run();
    rec.stop();
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
    return new Blob(chunks, { type: mime.split(';')[0] });
  }

  window.VideoDraw = VideoDraw;
  window.recordVideo = record;
})();
