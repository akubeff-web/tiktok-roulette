(() => {
  const canvas = document.getElementById('snow');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let w, h, flakes = [];
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round(Math.min(220, (w * h) / 6500));
    flakes = Array.from({ length: count }, () => spawn(true));
  }

  function spawn(anywhere) {
    const r = Math.random() * 1.8 + 0.5;
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -5,
      r,
      vy: r * 0.35 + Math.random() * 0.35,
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.004 + Math.random() * 0.01,
      alpha: 0.35 + Math.random() * 0.55,
    };
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(3, (now - last) / 16.67);
    last = now;
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.sway += f.swaySpeed * dt;
      f.y += f.vy * dt;
      f.x += Math.sin(f.sway) * 0.3 * dt;
      if (f.y > h + 5) Object.assign(f, spawn(false));
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  resize();
  requestAnimationFrame(frame);
})();
