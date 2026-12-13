/**
 * Generated placeholder assets for the demo media library: Almanac-style "plates" (a chart-like
 * composition on slate stock) and a minimal one-page PDF. They are real files, stored through the
 * storage adapter, and say they are placeholders.
 */

function rng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const escapeXml = (value: string) =>
  value.replace(
    /[<>&'"]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!,
  );

export function renderPlateSvg({ seed, title }: { seed: number; title: string }): string {
  const next = rng(seed + 1);
  const w = 1600;
  const h = 1000;
  const paper = ['#c9d0d8', '#d3d9e0', '#bfc7d0', '#dde2e8'][Math.floor(next() * 4)]!;
  const ink = '#141b24';
  const accent = '#a3195b';
  const rule = '#9aa5b1';
  const variant = Math.floor(next() * 3);
  const parts: string[] = [];

  for (let x = 100; x < w; x += 100) {
    parts.push(
      `<line x1="${x}" y1="80" x2="${x}" y2="${h - 140}" stroke="${rule}" stroke-width="1"/>`,
    );
  }
  for (let y = 80; y < h - 120; y += 100) {
    parts.push(
      `<line x1="80" y1="${y}" x2="${w - 80}" y2="${y}" stroke="${rule}" stroke-width="1"/>`,
    );
  }

  const series = (amp: number, freq: number, phase: number, color: string, width: number) => {
    const pts: string[] = [];
    for (let x = 80; x <= w - 80; x += 20) {
      const y =
        h / 2 -
        60 +
        Math.sin(x / freq + phase) * amp +
        Math.sin(x / (freq / 2.7) + phase * 2) * (amp / 4);
      pts.push(`${x},${y.toFixed(1)}`);
    }
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  };

  if (variant === 0) {
    parts.push(series(180 + next() * 80, 160 + next() * 80, next() * 6, ink, 2));
    parts.push(series(120 + next() * 60, 220 + next() * 60, next() * 6, accent, 4));
  } else if (variant === 1) {
    for (let i = 0; i < 14; i++) {
      const bh = 80 + next() * 520;
      const x = 120 + i * 100;
      parts.push(
        `<rect x="${x}" y="${h - 140 - bh}" width="56" height="${bh.toFixed(0)}" fill="${i === 9 ? accent : ink}"/>`,
      );
    }
  } else {
    for (let i = 0; i < 7; i++) {
      const r = 60 + i * 55;
      parts.push(
        `<circle cx="${w / 2}" cy="${h / 2 - 60}" r="${r}" fill="none" stroke="${i === 3 ? accent : ink}" stroke-width="${i === 3 ? 4 : 2}"/>`,
      );
    }
  }

  parts.push(
    `<line x1="80" y1="${h - 110}" x2="${w - 80}" y2="${h - 110}" stroke="${ink}" stroke-width="3"/>`,
  );
  parts.push(
    `<text x="80" y="${h - 60}" font-family="Hanken Grotesk, Helvetica, Arial, sans-serif" font-size="40" font-weight="600" fill="${ink}">${escapeXml(title)}</text>`,
  );
  parts.push(
    `<text x="${w - 80}" y="${h - 60}" text-anchor="end" font-family="IBM Plex Mono, monospace" font-size="28" fill="${ink}">placeholder plate</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escapeXml(title)}"><rect width="${w}" height="${h}" fill="${paper}"/>${parts.join('')}</svg>`;
}

/** A valid single-page PDF with one line of text, built by hand so no PDF library is needed. */
export function renderSimplePdf(title: string): Uint8Array {
  const text = title.replace(/[()\\]/g, (c) => `\\${c}`);
  const stream = `BT /F1 28 Tf 72 720 Td (${text}) Tj ET\nBT /F1 12 Tf 72 690 Td (OrvenCMS demo document - placeholder) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
