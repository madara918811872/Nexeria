// shareCard.js — draws a shareable Instagram-story-style progress card
// onto a canvas. Pure rendering module: takes plain data in, draws pixels
// out. No business logic (streaks/XP/etc. are computed in app.js and
// passed in), no network calls — works fully offline like the rest of Nexeria.

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function drawShareCard(canvas, data) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;   // 1080
  const H = canvas.height;  // 1920

  // Wait for the web fonts to be ready so text doesn't fall back to a
  // generic sans mid-render.
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch (e) { /* proceed with fallback fonts */ }
  }

  // ---- Background ----
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#070A14');
  bg.addColorStop(1, '#05070D');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow1 = ctx.createRadialGradient(W * 0.15, H * 0.05, 0, W * 0.15, H * 0.05, W * 0.9);
  glow1.addColorStop(0, 'rgba(79,142,255,0.18)');
  glow1.addColorStop(1, 'rgba(79,142,255,0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.9, H * 0.75, 0, W * 0.9, H * 0.75, W * 0.7);
  glow2.addColorStop(0, 'rgba(29,78,216,0.16)');
  glow2.addColorStop(1, 'rgba(29,78,216,0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // ---- Logo + wordmark ----
  try {
    const logo = await loadImage(data.logoSrc);
    const logoSize = 120;
    ctx.drawImage(logo, W / 2 - logoSize / 2, 90, logoSize, logoSize);
  } catch (e) { /* logo failed to load — proceed without it */ }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#F3F6FC';
  ctx.font = '700 56px "Space Grotesk", sans-serif';
  ctx.fillText('Nexeria', W / 2, 275);

  // ---- Greeting ----
  ctx.font = '500 34px "Inter", sans-serif';
  ctx.fillStyle = '#8B93A7';
  ctx.fillText(`${data.name}'s Progress`, W / 2, 330);

  // ---- Hero streak card ----
  const heroY = 400;
  const heroH = 420;
  const heroX = 90;
  const heroW = W - heroX * 2;

  const heroGrad = ctx.createLinearGradient(heroX, heroY, heroX, heroY + heroH);
  heroGrad.addColorStop(0, 'rgba(79,142,255,0.16)');
  heroGrad.addColorStop(1, 'rgba(29,78,216,0.08)');
  ctx.fillStyle = heroGrad;
  roundRect(ctx, heroX, heroY, heroW, heroH, 40);
  ctx.fill();
  ctx.strokeStyle = 'rgba(94,138,255,0.35)';
  ctx.lineWidth = 2;
  roundRect(ctx, heroX, heroY, heroW, heroH, 40);
  ctx.stroke();

  ctx.font = '120px sans-serif';
  ctx.fillText('🔥', W / 2, heroY + 160);

  ctx.font = '800 150px "Space Grotesk", sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(String(data.streak), W / 2, heroY + 310);

  ctx.font = '700 32px "Inter", sans-serif';
  ctx.fillStyle = '#8B93A7';
  ctx.letterSpacing = '4px';
  ctx.fillText('DAY STREAK', W / 2, heroY + 365);
  ctx.letterSpacing = '0px';

  // ---- Level / XP ----
  const lvlY = heroY + heroH + 70;
  ctx.font = '600 34px "Inter", sans-serif';
  ctx.fillStyle = '#F3F6FC';
  ctx.fillText(`${data.levelName} · Level ${data.level}`, W / 2, lvlY);

  const barW = 700;
  const barX = W / 2 - barW / 2;
  const barY = lvlY + 30;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  roundRect(ctx, barX, barY, barW, 20, 10);
  ctx.fill();
  const xpGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  xpGrad.addColorStop(0, '#4F8EFF');
  xpGrad.addColorStop(1, '#8B5CF6');
  ctx.fillStyle = xpGrad;
  const pct = Math.max(0.03, Math.min(1, data.xpProgress));
  roundRect(ctx, barX, barY, barW * pct, 20, 10);
  ctx.fill();

  // ---- Stat grid (2x2) ----
  const stats = [
    { label: 'HOURS STUDIED', value: data.totalHours },
    { label: 'SESSIONS', value: data.totalSessions },
    { label: 'SUBJECTS', value: data.totalSubjects },
    { label: 'BADGES EARNED', value: `${data.badgesEarned}/${data.badgesTotal}` },
  ];
  const gridTop = barY + 90;
  const gridGap = 24;
  const cellW = (heroW - gridGap) / 2;
  const cellH = 180;

  stats.forEach((s, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = heroX + col * (cellW + gridGap);
    const y = gridTop + row * (cellH + gridGap);

    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    roundRect(ctx, x, y, cellW, cellH, 28);
    ctx.fill();
    ctx.strokeStyle = 'rgba(94,138,255,0.16)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, x, y, cellW, cellH, 28);
    ctx.stroke();

    ctx.font = '800 64px "Space Grotesk", sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(s.value), x + cellW / 2, y + 90);

    ctx.font = '600 22px "Inter", sans-serif';
    ctx.fillStyle = '#8B93A7';
    ctx.fillText(s.label, x + cellW / 2, y + 130);
  });

  // ---- Footer ----
  const footerY = gridTop + cellH * 2 + gridGap + 90;
  ctx.font = 'italic 500 30px "Inter", sans-serif';
  ctx.fillStyle = '#5B9CFF';
  ctx.fillText('"Study Once. Remember Forever."', W / 2, footerY);

  ctx.font = '500 24px "Inter", sans-serif';
  ctx.fillStyle = '#5B6478';
  ctx.fillText(data.dateStr, W / 2, footerY + 50);
}

export async function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png', 0.95));
}
