import fs from 'node:fs';
import path from 'node:path';
import {
  PROJECT_TEMPLATES,
  buildTemplateSeedData,
  parseImportedTextToEpisode,
} from './templates.mjs';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getSvgDimensions(aspect = '16:9') {
  switch (aspect) {
    case '9:16':
      return [720, 1280];
    case '3:4':
      return [768, 1024];
    case '4:5':
      return [800, 1000];
    case '1:1':
      return [960, 960];
    case '2.39:1':
      return [1280, 536];
    case '16:9':
    default:
      return [1280, 720];
  }
}

/**
 * Generates domain-specific atmospheric SVG storyboard / key visual / 3D stage frames
 * inside `workspaces/<project>/media/` so every template opens with genuine bespoke visual assets
 * on disk that users can inspect, edit, or replace by dragging in real images/videos.
 */
function buildFrameSvg({
  code,
  sceneLabel,
  palette,
  motif,
  aspect = '16:9',
}) {
  const [w, h] = getSvgDimensions(aspect);
  const [c0, c1, c2, glow] = palette;
  const safeCode = escapeXml(code);
  const safeLabel = escapeXml(sceneLabel);
  const cx = w * 0.5;
  const cy = h * 0.48;
  const minDim = Math.min(w, h);

  const motifs = {
    /* ── 1. COMMERCIAL TVC (SILENCE PRO) ── */
    tvc_subway: `
      <g opacity="0.72">
        <line x1="0" y1="${h * 0.24}" x2="${w}" y2="${h * 0.24}" stroke="${glow}" stroke-width="5" opacity="0.45" filter="url(#blurSm)"/>
        <line x1="0" y1="${h * 0.32}" x2="${w * 0.72}" y2="${h * 0.32}" stroke="#FFB347" stroke-width="3" opacity="0.4" filter="url(#blurSm)"/>
        <line x1="${w * 0.25}" y1="${h * 0.64}" x2="${w}" y2="${h * 0.64}" stroke="#FF6B57" stroke-width="4" opacity="0.36" filter="url(#blurSm)"/>
      </g>
      <!-- Chaotic noise wave on left turning into flat silence on right -->
      <path d="M${w * 0.08} ${cy} L${w * 0.14} ${cy - 68} L${w * 0.19} ${cy + 74} L${w * 0.25} ${cy - 92} L${w * 0.31} ${cy + 85} L${w * 0.37} ${cy - 60} L${w * 0.43} ${cy + 46} L${w * 0.49} ${cy}" fill="none" stroke="${glow}" stroke-width="3.5" stroke-linecap="round" filter="url(#blurSm)"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.22}" fill="#090D14" stroke="#64D2FF" stroke-width="2.2" opacity="0.94"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.28}" fill="none" stroke="#64D2FF" stroke-opacity="0.28" stroke-width="1.5" stroke-dasharray="8 8"/>
      <line x1="${cx + minDim * 0.22}" y1="${cy}" x2="${w * 0.92}" y2="${cy}" stroke="#64D2FF" stroke-width="2.5" stroke-linecap="round"/>
      <text x="${w * 0.12}" y="${h * 0.2}" fill="#FF8C6B" font-family="ui-monospace, monospace" font-size="20" letter-spacing="2">86 dB · METRO</text>
      <text x="${w * 0.88}" y="${h * 0.2}" text-anchor="end" fill="#64D2FF" font-family="ui-monospace, monospace" font-size="20" letter-spacing="2">0 dB · ANC LOCKED</text>
    `,
    tvc_stage3d: `
      <!-- 3D Studio Isometric Grid & Rim Softbox Rig -->
      <g stroke="#64D2FF" stroke-opacity="0.16" stroke-width="1">
        <line x1="${w * 0.15}" y1="${h * 0.72}" x2="${w * 0.85}" y2="${h * 0.72}"/>
        <line x1="${w * 0.22}" y1="${h * 0.62}" x2="${w * 0.78}" y2="${h * 0.62}"/>
        <line x1="${w * 0.3}" y1="${h * 0.54}" x2="${w * 0.7}" y2="${h * 0.54}"/>
        <line x1="${cx}" y1="${h * 0.54}" x2="${cx}" y2="${h * 0.84}"/>
        <line x1="${w * 0.35}" y1="${h * 0.54}" x2="${w * 0.16}" y2="${h * 0.84}"/>
        <line x1="${w * 0.65}" y1="${h * 0.54}" x2="${w * 0.84}" y2="${h * 0.84}"/>
      </g>
      <!-- Overhead Softbox Strip Light -->
      <rect x="${w * 0.3}" y="${h * 0.15}" width="${w * 0.4}" height="10" rx="5" fill="#E8F4FF" filter="url(#blurSm)"/>
      <polygon points="${w * 0.32},${h * 0.16} ${w * 0.68},${h * 0.16} ${w * 0.78},${h * 0.72} ${w * 0.22},${h * 0.72}" fill="${glow}" opacity="0.1"/>
      <!-- 3D Wireframe Bounding Box & Headphone Core -->
      <rect x="${cx - minDim * 0.21}" y="${cy - minDim * 0.18}" width="${minDim * 0.42}" height="${minDim * 0.36}" rx="12" fill="none" stroke="#64D2FF" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="7 6"/>
      <path d="M${cx - minDim * 0.13} ${cy + minDim * 0.04} A${minDim * 0.13} ${minDim * 0.15} 0 0 1 ${cx + minDim * 0.13} ${cy + minDim * 0.04}" fill="none" stroke="#D5E4F7" stroke-width="9" stroke-linecap="round"/>
      <ellipse cx="${cx - minDim * 0.13}" cy="${cy + minDim * 0.06}" rx="${minDim * 0.048}" ry="${minDim * 0.075}" fill="#17202E" stroke="${glow}" stroke-width="2"/>
      <ellipse cx="${cx + minDim * 0.13}" cy="${cy + minDim * 0.06}" rx="${minDim * 0.048}" ry="${minDim * 0.075}" fill="#17202E" stroke="${glow}" stroke-width="2"/>
      <!-- Camera Frustum Indicator -->
      <polygon points="${w * 0.16},${h * 0.76} ${w * 0.23},${h * 0.72} ${w * 0.23},${h * 0.8}" fill="none" stroke="#38D9A9" stroke-width="1.6"/>
      <text x="${w * 0.12}" y="${h * 0.14}" fill="#64D2FF" font-family="ui-monospace, monospace" font-size="16" letter-spacing="2">3D STAGE · 85MM · 35° HERO RIG</text>
    `,
    tvc_headphone: `
      <ellipse cx="${cx}" cy="${h * 0.44}" rx="${minDim * 0.36}" ry="${minDim * 0.28}" fill="${glow}" opacity="0.16" filter="url(#blurLg)"/>
      <ellipse cx="${cx}" cy="${h * 0.77}" rx="${w * 0.26}" ry="${h * 0.045}" fill="#05070B" stroke="${glow}" stroke-opacity="0.3" stroke-width="1.2"/>
      <!-- Sleek Grade-5 Titanium Over-Ear Silhouette -->
      <path d="M${cx - minDim * 0.19} ${cy + minDim * 0.05} C${cx - minDim * 0.2} ${cy - minDim * 0.28} ${cx + minDim * 0.2} ${cy - minDim * 0.28} ${cx + minDim * 0.19} ${cy + minDim * 0.05}" fill="none" stroke="#9AA8BC" stroke-width="18" stroke-linecap="round"/>
      <path d="M${cx - minDim * 0.19} ${cy + minDim * 0.05} C${cx - minDim * 0.2} ${cy - minDim * 0.28} ${cx + minDim * 0.2} ${cy - minDim * 0.28} ${cx + minDim * 0.19} ${cy + minDim * 0.05}" fill="none" stroke="#F0F6FF" stroke-opacity="0.55" stroke-width="3" stroke-linecap="round"/>
      <rect x="${cx - minDim * 0.25}" y="${cy - minDim * 0.02}" width="${minDim * 0.11}" height="${minDim * 0.2}" rx="${minDim * 0.055}" fill="#1C2330" stroke="#BCC8D9" stroke-width="2.2"/>
      <rect x="${cx + minDim * 0.14}" y="${cy - minDim * 0.02}" width="${minDim * 0.11}" height="${minDim * 0.2}" rx="${minDim * 0.055}" fill="#1C2330" stroke="#BCC8D9" stroke-width="2.2"/>
      <circle cx="${cx + minDim * 0.195}" cy="${cy + minDim * 0.12}" r="4.5" fill="${glow}" filter="url(#blurSm)"/>
      <circle cx="${cx + minDim * 0.195}" cy="${cy + minDim * 0.12}" r="2.2" fill="#FFFFFF"/>
    `,
    tvc_macro: `
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.34}" fill="#121822" stroke="#8FA1BA" stroke-width="3"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.27}" fill="none" stroke="${glow}" stroke-opacity="0.55" stroke-width="1.5"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.19}" fill="none" stroke="#C5D4E8" stroke-opacity="0.4" stroke-width="1.2" stroke-dasharray="4 6"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.11}" fill="none" stroke="${glow}" stroke-opacity="0.4" stroke-width="1.2"/>
      <!-- Phase-cancelling opposite sine waves -->
      <path d="M${w * 0.1} ${cy} Q${w * 0.24} ${cy - 75} ${w * 0.38} ${cy} T${w * 0.66} ${cy} T${w * 0.9} ${cy}" fill="none" stroke="${glow}" stroke-width="3" opacity="0.85" filter="url(#blurSm)"/>
      <path d="M${w * 0.1} ${cy} Q${w * 0.24} ${cy + 75} ${w * 0.38} ${cy} T${w * 0.66} ${cy} T${w * 0.9} ${cy}" fill="none" stroke="#DCEEFF" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="6 5"/>
    `,
    tvc_endcard: `
      <polygon points="${w * 0.32},0 ${w * 0.44},0 ${w * 0.54},${h} ${w * 0.18},${h}" fill="#FFFFFF" opacity="0.06"/>
      <circle cx="${w * 0.34}" cy="${h * 0.48}" r="${minDim * 0.16}" fill="${glow}" opacity="0.18" filter="url(#blurLg)"/>
      <path d="M${w * 0.27} ${h * 0.54} C${w * 0.27} ${h * 0.33} ${w * 0.41} ${h * 0.33} ${w * 0.41} ${h * 0.54}" fill="none" stroke="#CFD9E8" stroke-width="12" stroke-linecap="round"/>
      <rect x="${w * 0.245}" y="${h * 0.5}" width="32" height="58" rx="16" fill="#1C2330" stroke="#9AA8BC" stroke-width="2"/>
      <rect x="${w * 0.385}" y="${h * 0.5}" width="32" height="58" rx="16" fill="#1C2330" stroke="#9AA8BC" stroke-width="2"/>
      <text x="${w * 0.56}" y="${h * 0.46}" fill="#F5F8FC" font-family="-apple-system, 'PingFang SC', sans-serif" font-size="44" font-weight="700" letter-spacing="2">SILENCE PRO</text>
      <text x="${w * 0.56}" y="${h * 0.54}" fill="#8FA4C2" font-family="-apple-system, 'PingFang SC', sans-serif" font-size="22" letter-spacing="4">喧嚣，止于耳畔</text>
    `,

    /* ── 2. MUSIC MV (NEON RAIN 124 BPM) ── */
    mv_neon_rain: `
      <ellipse cx="${w * 0.5}" cy="${h * 0.38}" rx="${w * 0.36}" ry="${h * 0.2}" fill="${glow}" opacity="0.24" filter="url(#blurLg)"/>
      <ellipse cx="${w * 0.28}" cy="${h * 0.44}" rx="${w * 0.22}" ry="${h * 0.14}" fill="#00F0FF" opacity="0.18" filter="url(#blurLg)"/>
      <!-- Perspective Rain-Slick Viaduct -->
      <polygon points="${w * 0.38},${h * 0.52} ${w * 0.62},${h * 0.52} ${w * 0.94},${h} ${w * 0.06},${h}" fill="#0B0918" stroke="${glow}" stroke-opacity="0.32" stroke-width="1.5"/>
      <line x1="${cx}" y1="${h * 0.52}" x2="${cx}" y2="${h}" stroke="#00F0FF" stroke-opacity="0.55" stroke-width="3" stroke-dasharray="18 16"/>
      <rect x="${w * 0.12}" y="${h * 0.16}" width="16" height="${h * 0.34}" rx="6" fill="${glow}" opacity="0.65" filter="url(#blurSm)"/>
      <rect x="${w * 0.86}" y="${h * 0.18}" width="16" height="${h * 0.32}" rx="6" fill="#00F0FF" opacity="0.65" filter="url(#blurSm)"/>
      <!-- Silhouetted Singer Walking -->
      <circle cx="${cx}" cy="${h * 0.46}" r="14" fill="#080612"/>
      <path d="M${cx - 22} ${h * 0.64} L${cx - 10} ${h * 0.48} L${cx + 10} ${h * 0.48} L${cx + 22} ${h * 0.64} Z" fill="#080612"/>
      <text x="${w - 56}" y="76" text-anchor="end" fill="#00F0FF" font-family="ui-monospace, monospace" font-size="20" letter-spacing="2">124 BPM · 4/4</text>
    `,
    mv_synth: `
      <rect x="${w * 0.12}" y="${h * 0.24}" width="${w * 0.76}" height="${h * 0.5}" rx="22" fill="#0B0A1F" stroke="#00F0FF" stroke-opacity="0.45" stroke-width="1.8"/>
      <!-- Equalizer Spectrum Bars -->
      <g fill="${glow}" opacity="0.82">
        ${[0.2, 0.45, 0.72, 0.52, 0.88, 0.62, 0.95, 0.48, 0.78, 0.92, 0.58, 0.34]
          .map((v, i) => {
            const bw = (w * 0.64) / 12 - 10;
            const bx = w * 0.18 + i * ((w * 0.64) / 12);
            const bh = h * 0.32 * v;
            const by = h * 0.62 - bh;
            return `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="5" fill="${i % 2 === 0 ? glow : '#00F0FF'}"/>`;
          })
          .join('')}
      </g>
      <text x="${w * 0.16}" y="${h * 0.31}" fill="#B8C4F0" font-family="ui-monospace, monospace" font-size="18" letter-spacing="2">BAR 3-4 · SYNTH RISER · 124 BPM</text>
    `,
    mv_laser_drop: `
      <circle cx="${cx}" cy="${h * 0.48}" r="${minDim * 0.36}" fill="${glow}" opacity="0.28" filter="url(#blurLg)"/>
      <g stroke-linecap="round">
        <line x1="${cx}" y1="${h * 0.46}" x2="${w * 0.04}" y2="${h * 0.08}" stroke="${glow}" stroke-width="5" opacity="0.82" filter="url(#blurSm)"/>
        <line x1="${cx}" y1="${h * 0.46}" x2="${w * 0.96}" y2="${h * 0.08}" stroke="#00F0FF" stroke-width="5" opacity="0.82" filter="url(#blurSm)"/>
        <line x1="${cx}" y1="${h * 0.46}" x2="${w * 0.14}" y2="${h * 0.04}" stroke="#00F0FF" stroke-width="3" opacity="0.65"/>
        <line x1="${cx}" y1="${h * 0.46}" x2="${w * 0.86}" y2="${h * 0.04}" stroke="${glow}" stroke-width="3" opacity="0.65"/>
        <line x1="${cx}" y1="${h * 0.46}" x2="${w * 0.02}" y2="${h * 0.72}" stroke="${glow}" stroke-width="3.5" opacity="0.5"/>
        <line x1="${cx}" y1="${h * 0.46}" x2="${w * 0.98}" y2="${h * 0.72}" stroke="#00F0FF" stroke-width="3.5" opacity="0.5"/>
      </g>
      <circle cx="${cx}" cy="${h * 0.46}" r="${minDim * 0.16}" fill="none" stroke="#FFFFFF" stroke-opacity="0.7" stroke-width="2.5"/>
      <circle cx="${cx}" cy="${h * 0.46}" r="${minDim * 0.25}" fill="none" stroke="${glow}" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="10 8"/>
    `,
    mv_singer: `
      <circle cx="${cx}" cy="${h * 0.42}" r="${minDim * 0.28}" fill="${glow}" opacity="0.24" filter="url(#blurLg)"/>
      <circle cx="${cx}" cy="${h * 0.42}" r="${minDim * 0.17}" fill="#120E24" stroke="#00F0FF" stroke-width="2"/>
      <!-- Neon Visor Reflection -->
      <rect x="${cx - minDim * 0.12}" y="${h * 0.37}" width="${minDim * 0.24}" height="${minDim * 0.065}" rx="12" fill="#00F0FF" opacity="0.72" filter="url(#blurSm)"/>
      <rect x="${cx - minDim * 0.11}" y="${h * 0.375}" width="${minDim * 0.22}" height="${minDim * 0.05}" rx="10" fill="#E8FFFF" opacity="0.88"/>
      <path d="M${cx - minDim * 0.24} ${h * 0.86} Q${cx} ${h * 0.56} ${cx + minDim * 0.24} ${h * 0.86} Z" fill="#100C1E" stroke="${glow}" stroke-opacity="0.5" stroke-width="1.8"/>
      <!-- Vocal Ripple Rings -->
      <circle cx="${cx}" cy="${h * 0.5}" r="${minDim * 0.09}" fill="none" stroke="${glow}" stroke-opacity="0.5" stroke-width="1.5" stroke-dasharray="5 5"/>
    `,

    /* ── 3. BRAND & CHARACTER VISUAL DESIGN (ORIENTAL MECHA QINGLUAN) ── */
    mecha_turnaround: `
      <!-- Orthographic Turnaround Measurement Grid -->
      <g stroke="#2EE6C5" stroke-opacity="0.16" stroke-width="1">
        <line x1="${w * 0.08}" y1="${h * 0.2}" x2="${w * 0.92}" y2="${h * 0.2}"/>
        <line x1="${w * 0.08}" y1="${h * 0.42}" x2="${w * 0.92}" y2="${h * 0.42}"/>
        <line x1="${w * 0.08}" y1="${h * 0.64}" x2="${w * 0.92}" y2="${h * 0.64}"/>
        <line x1="${w * 0.08}" y1="${h * 0.82}" x2="${w * 0.92}" y2="${h * 0.82}"/>
      </g>
      <!-- 3 Orthographic Views: FRONT / 45° / BACK -->
      ${[0.24, 0.5, 0.76]
        .map(
          (px, idx) => `
        <g transform="translate(${(w * px).toFixed(1)}, ${(h * 0.5).toFixed(1)})">
          <ellipse cx="0" cy="-120" rx="58" ry="58" fill="${glow}" opacity="0.14" filter="url(#blurSm)"/>
          <polygon points="0,-165 24,-135 0,-105 -24,-135" fill="#143A40" stroke="${glow}" stroke-width="2"/>
          <polygon points="-58,-92 58,-92 38,18 -38,18" fill="#123036" stroke="${glow}" stroke-width="2"/>
          <polygon points="-86,-106 -44,-70 -54,-24 -94,-56" fill="#FF5A4E" opacity="0.72"/>
          <polygon points="86,-106 44,-70 54,-24 94,-56" fill="#FF5A4E" opacity="0.72"/>
          <rect x="-30" y="24" width="22" height="145" rx="6" fill="#0F262B" stroke="#2EE6C5" stroke-width="1.5"/>
          <rect x="8" y="24" width="22" height="145" rx="6" fill="#0F262B" stroke="#2EE6C5" stroke-width="1.5"/>
          <text x="0" y="205" text-anchor="middle" fill="#9CEAD9" font-family="ui-monospace, monospace" font-size="16" letter-spacing="2">${
            idx === 0 ? 'FRONT 0°' : idx === 1 ? 'THREE-QUARTER 45°' : 'BACK 180°'
          }</text>
        </g>`
        )
        .join('')}
    `,
    mecha_citadel: `
      <circle cx="${cx}" cy="${h * 0.42}" r="${minDim * 0.34}" fill="none" stroke="${glow}" stroke-opacity="0.52" stroke-width="3.5"/>
      <circle cx="${cx}" cy="${h * 0.42}" r="${minDim * 0.27}" fill="none" stroke="#2EE6C5" stroke-opacity="0.38" stroke-width="1.8" stroke-dasharray="14 8"/>
      <!-- Oriental Floating Sky-Forge Eaves -->
      <path d="M${w * 0.2} ${h * 0.5} Q${cx} ${h * 0.36} ${w * 0.8} ${h * 0.5} L${w * 0.72} ${h * 0.55} L${w * 0.28} ${h * 0.55} Z" fill="#102C32" stroke="#2EE6C5" stroke-width="2"/>
      <path d="M${w * 0.28} ${h * 0.4} Q${cx} ${h * 0.29} ${w * 0.72} ${h * 0.4} L${w * 0.65} ${h * 0.44} L${w * 0.35} ${h * 0.44} Z" fill="#173D44" stroke="${glow}" stroke-width="2"/>
      <rect x="${w * 0.36}" y="${h * 0.55}" width="${w * 0.28}" height="${h * 0.22}" fill="#0C2025" stroke="#2EE6C5" stroke-opacity="0.45" stroke-width="1.5"/>
      <ellipse cx="${cx}" cy="${h * 0.8}" rx="${w * 0.44}" ry="${h * 0.08}" fill="#2EE6C5" opacity="0.14" filter="url(#blurLg)"/>
    `,
    mecha_poster: `
      <!-- 3:4 Vertical Hero Poster Composition with Top Title Safe Area -->
      <rect x="${w * 0.09}" y="${h * 0.08}" width="${w * 0.82}" height="${h * 0.14}" rx="10" fill="none" stroke="#2EE6C5" stroke-opacity="0.22" stroke-dasharray="6 6"/>
      <text x="${cx}" y="${h * 0.165}" text-anchor="middle" fill="#DDFCF5" font-family="-apple-system, 'PingFang SC', sans-serif" font-size="42" font-weight="700" letter-spacing="10">东方机甲 · 青鸾</text>
      <!-- Radiant Bronze-Jade Wing Halo -->
      <circle cx="${cx}" cy="${h * 0.52}" r="${minDim * 0.36}" fill="${glow}" opacity="0.16" filter="url(#blurLg)"/>
      <circle cx="${cx}" cy="${h * 0.52}" r="${minDim * 0.32}" fill="none" stroke="#2EE6C5" stroke-opacity="0.55" stroke-width="2.5"/>
      <polygon points="${cx},${h * 0.26} ${cx + minDim * 0.3},${h * 0.46} ${cx},${h * 0.52} ${cx - minDim * 0.3},${h * 0.46}" fill="#FF5A4E" opacity="0.38"/>
      <polygon points="${cx},${h * 0.34} ${cx + minDim * 0.24},${h * 0.58} ${cx},${h * 0.64} ${cx - minDim * 0.24},${h * 0.58}" fill="#2EE6C5" opacity="0.28"/>
      <!-- Hero Mecha Crest Silhouette -->
      <polygon points="${cx},${h * 0.35} ${cx + 52},${h * 0.45} ${cx + 34},${h * 0.72} ${cx - 34},${h * 0.72} ${cx - 52},${h * 0.45}" fill="#102D33" stroke="#2EE6C5" stroke-width="2.5"/>
      <rect x="${w * 0.74}" y="${h * 0.73}" width="54" height="54" rx="8" fill="#FF5A4E" opacity="0.9"/>
      <text x="${w * 0.74 + 27}" y="${h * 0.73 + 36}" text-anchor="middle" fill="#FFF4F0" font-family="'PingFang SC', serif" font-size="24" font-weight="700">青鸾</text>
    `,
    mecha_square: `
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.38}" fill="${glow}" opacity="0.16" filter="url(#blurLg)"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.32}" fill="none" stroke="#2EE6C5" stroke-width="3"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.24}" fill="none" stroke="${glow}" stroke-width="2" stroke-dasharray="10 6"/>
      <polygon points="${cx},${cy - minDim * 0.22} ${cx + minDim * 0.22},${cy} ${cx},${cy + minDim * 0.22} ${cx - minDim * 0.22},${cy}" fill="#102C32" stroke="#2EE6C5" stroke-width="2.5"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.08}" fill="${glow}" opacity="0.88"/>
      <text x="${cx}" y="${h * 0.85}" text-anchor="middle" fill="#DDFCF5" font-family="ui-monospace, monospace" font-size="22" letter-spacing="5">QINGLUAN · 1:1 SOCIAL KV</text>
    `,

    /* ── 4. URBAN SUSPENSE SHORT DRAMA (FOG HARBOR) ── */
    harbor: `
      <ellipse cx="${w * 0.52}" cy="${h * 0.43}" rx="${w * 0.38}" ry="${h * 0.14}" fill="${glow}" opacity="0.22" filter="url(#blurLg)"/>
      <rect x="0" y="${h * 0.56}" width="${w}" height="${h * 0.44}" fill="url(#water)"/>
      <path d="M0 ${h * 0.56} L${w * 0.68} ${h * 0.56} L${w * 0.54} ${h * 0.61} L0 ${h * 0.62} Z" fill="#0B111B" opacity="0.88"/>
      <rect x="${w * 0.62}" y="${h * 0.36}" width="8" height="${h * 0.21}" rx="3" fill="#17202E"/>
      <circle cx="${w * 0.624}" cy="${h * 0.36}" r="14" fill="${glow}" filter="url(#blurSm)"/>
      <circle cx="${w * 0.624}" cy="${h * 0.36}" r="4" fill="#FFF7E2"/>
      <ellipse cx="${w * 0.624}" cy="${h * 0.69}" rx="42" ry="92" fill="${glow}" opacity="0.24" filter="url(#blurLg)"/>
      <g stroke="#CBD8EA" stroke-opacity="0.2" stroke-width="1.2">
        <line x1="${w * 0.18}" y1="${h * 0.14}" x2="${w * 0.12}" y2="${h * 0.32}"/>
        <line x1="${w * 0.46}" y1="${h * 0.1}" x2="${w * 0.41}" y2="${h * 0.28}"/>
        <line x1="${w * 0.81}" y1="${h * 0.18}" x2="${w * 0.75}" y2="${h * 0.38}"/>
        <line x1="${w * 0.29}" y1="${h * 0.36}" x2="${w * 0.24}" y2="${h * 0.52}"/>
      </g>
    `,
    booth: `
      <rect x="${w * 0.22}" y="${h * 0.18}" width="${w * 0.56}" height="${h * 0.66}" rx="18" fill="#0E141F" stroke="#394B63" stroke-width="2" opacity="0.9"/>
      <rect x="${w * 0.26}" y="${h * 0.22}" width="${w * 0.48}" height="${h * 0.56}" rx="10" fill="url(#innerGlow)"/>
      <circle cx="${w * 0.5}" cy="${h * 0.42}" r="${minDim * 0.14}" fill="#0A0F18" opacity="0.85"/>
      <path d="M${w * 0.34} ${h * 0.78} Q${w * 0.5} ${h * 0.52} ${w * 0.66} ${h * 0.78} Z" fill="#0A0F18" opacity="0.92"/>
      <rect x="${w * 0.44}" y="${h * 0.48}" width="${w * 0.11}" height="${h * 0.09}" rx="10" fill="${glow}" opacity="0.72" filter="url(#blurSm)"/>
      <rect x="${w * 0.455}" y="${h * 0.49}" width="${w * 0.08}" height="${h * 0.07}" rx="7" fill="#E9F6FF"/>
      <circle cx="${w * 0.31}" cy="${h * 0.29}" r="4" fill="#FFFFFF" opacity="0.35"/>
      <circle cx="${w * 0.68}" cy="${h * 0.34}" r="3" fill="#FFFFFF" opacity="0.3"/>
      <circle cx="${w * 0.63}" cy="${h * 0.55}" r="5" fill="#FFFFFF" opacity="0.22"/>
    `,
    waveform: `
      <rect x="${w * 0.1}" y="${h * 0.27}" width="${w * 0.8}" height="${h * 0.44}" rx="28" fill="#0B0F17" stroke="#2D3C54" stroke-width="1.5"/>
      <line x1="${w * 0.14}" y1="${h * 0.49}" x2="${w * 0.86}" y2="${h * 0.49}" stroke="#27364B" stroke-width="1"/>
      <path d="M${w * 0.15} ${h * 0.49} L${w * 0.23} ${h * 0.49} L${w * 0.27} ${h * 0.39} L${w * 0.31} ${h * 0.58} L${w * 0.36} ${h * 0.33} L${w * 0.41} ${h * 0.64} L${w * 0.46} ${h * 0.42} L${w * 0.51} ${h * 0.54} L${w * 0.56} ${h * 0.31} L${w * 0.61} ${h * 0.66} L${w * 0.67} ${h * 0.44} L${w * 0.72} ${h * 0.52} L${w * 0.85} ${h * 0.49}" fill="none" stroke="${glow}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" filter="url(#blurSm)"/>
      <path d="M${w * 0.15} ${h * 0.49} L${w * 0.23} ${h * 0.49} L${w * 0.27} ${h * 0.39} L${w * 0.31} ${h * 0.58} L${w * 0.36} ${h * 0.33} L${w * 0.41} ${h * 0.64} L${w * 0.46} ${h * 0.42} L${w * 0.51} ${h * 0.54} L${w * 0.56} ${h * 0.31} L${w * 0.61} ${h * 0.66} L${w * 0.67} ${h * 0.44} L${w * 0.72} ${h * 0.52} L${w * 0.85} ${h * 0.49}" fill="none" stroke="#EAF5FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="${w * 0.16}" y="${h * 0.33}" fill="#8FA8C8" font-family="monospace" font-size="18" letter-spacing="2">00:17.04 · 48kHz · FERRY-09</text>
    `,
    radar: `
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.34}" fill="none" stroke="${glow}" stroke-opacity="0.28" stroke-width="1.5"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.23}" fill="none" stroke="${glow}" stroke-opacity="0.22" stroke-width="1.2"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.12}" fill="none" stroke="${glow}" stroke-opacity="0.18" stroke-width="1"/>
      <path d="M${cx} ${cy} L${cx + minDim * 0.24} ${cy - minDim * 0.2} A${minDim * 0.34} ${minDim * 0.34} 0 0 1 ${cx + minDim * 0.34} ${cy} Z" fill="${glow}" opacity="0.25" filter="url(#blurSm)"/>
      <circle cx="${cx + minDim * 0.14}" cy="${cy - minDim * 0.09}" r="9" fill="#FF6B57" filter="url(#blurSm)"/>
      <circle cx="${cx + minDim * 0.14}" cy="${cy - minDim * 0.09}" r="4" fill="#FFF3EE"/>
      <line x1="${cx - minDim * 0.34}" y1="${cy}" x2="${cx + minDim * 0.34}" y2="${cy}" stroke="#FFFFFF" stroke-opacity="0.12"/>
      <line x1="${cx}" y1="${cy - minDim * 0.34}" x2="${cx}" y2="${cy + minDim * 0.34}" stroke="#FFFFFF" stroke-opacity="0.12"/>
    `,
    corridor: `
      <polygon points="0,0 ${w * 0.34},${h * 0.3} ${w * 0.34},${h * 0.72} 0,${h}" fill="#0A0E16" opacity="0.86"/>
      <polygon points="${w},0 ${w * 0.66},${h * 0.3} ${w * 0.66},${h * 0.72} ${w},${h}" fill="#0A0E16" opacity="0.86"/>
      <rect x="${w * 0.34}" y="${h * 0.3}" width="${w * 0.32}" height="${h * 0.42}" fill="${glow}" opacity="0.26" filter="url(#blurLg)"/>
      <ellipse cx="${cx}" cy="${h * 0.48}" rx="${minDim * 0.06}" ry="${minDim * 0.06}" fill="#080B10"/>
      <path d="M${w * 0.41} ${h * 0.72} L${w * 0.44} ${h * 0.53} L${w * 0.56} ${h * 0.53} L${w * 0.59} ${h * 0.72} Z" fill="#080B10"/>
      <polygon points="${w * 0.34},${h * 0.72} ${w * 0.66},${h * 0.72} ${w * 0.85},${h} ${w * 0.15},${h}" fill="${glow}" opacity="0.14"/>
    `,
    window: `
      <rect x="${w * 0.12}" y="${h * 0.16}" width="${w * 0.76}" height="${h * 0.68}" rx="20" fill="#0E1522" stroke="#31415A" stroke-width="2"/>
      <circle cx="${w * 0.34}" cy="${h * 0.34}" r="66" fill="${glow}" opacity="0.32" filter="url(#blurLg)"/>
      <circle cx="${w * 0.67}" cy="${h * 0.56}" r="88" fill="#5CA4FF" opacity="0.22" filter="url(#blurLg)"/>
      <circle cx="${w * 0.52}" cy="${h * 0.46}" r="42" fill="#FFFFFF" opacity="0.12" filter="url(#blurSm)"/>
      <g fill="#E6F2FF" opacity="0.45">
        <circle cx="${w * 0.28}" cy="${h * 0.28}" r="5"/>
        <circle cx="${w * 0.44}" cy="${h * 0.38}" r="3.5"/>
        <circle cx="${w * 0.61}" cy="${h * 0.31}" r="6"/>
        <circle cx="${w * 0.71}" cy="${h * 0.49}" r="4"/>
        <circle cx="${w * 0.39}" cy="${h * 0.62}" r="5.5"/>
      </g>
    `,
    portrait: `
      <circle cx="${cx}" cy="${h * 0.37}" r="${minDim * 0.22}" fill="${glow}" opacity="0.28" filter="url(#blurLg)"/>
      <circle cx="${cx}" cy="${h * 0.37}" r="${minDim * 0.15}" fill="#141A24" stroke="${glow}" stroke-opacity="0.45" stroke-width="2"/>
      <path d="M${cx - minDim * 0.28} ${h * 0.86} Q${cx} ${h * 0.52} ${cx + minDim * 0.28} ${h * 0.86} Z" fill="#121822" stroke="#33435C" stroke-width="1.5"/>
    `,

    /* ── 5. TANG PALACE INTRIGUE (CHANG'AN SNOW NIGHT) ── */
    palace_snow: `
      <!-- Cold Snowy Night Sky Accent vs Warm Palace Lanterns -->
      <rect x="0" y="0" width="${w}" height="${h * 0.46}" fill="#162233" opacity="0.42"/>
      <!-- Sweeping Tang Upturned Roof Eaves -->
      <path d="M${w * 0.08} ${h * 0.4} Q${cx} ${h * 0.2} ${w * 0.92} ${h * 0.4} L${w * 0.84} ${h * 0.46} L${w * 0.16} ${h * 0.46} Z" fill="#2A1612" stroke="#C5D5E8" stroke-opacity="0.45" stroke-width="2"/>
      <!-- Vermilion Columns -->
      <rect x="${w * 0.24}" y="${h * 0.46}" width="20" height="${h * 0.38}" fill="#4A1E16"/>
      <rect x="${w * 0.74}" y="${h * 0.46}" width="20" height="${h * 0.38}" fill="#4A1E16"/>
      <!-- Hanging Warm Palace Lanterns -->
      <circle cx="${w * 0.33}" cy="${h * 0.55}" r="54" fill="${glow}" opacity="0.28" filter="url(#blurLg)"/>
      <rect x="${w * 0.318}" y="${h * 0.5}" width="26" height="44" rx="12" fill="#D94E28" stroke="${glow}" stroke-width="2"/>
      <circle cx="${w * 0.67}" cy="${h * 0.55}" r="54" fill="${glow}" opacity="0.28" filter="url(#blurLg)"/>
      <rect x="${w * 0.658}" y="${h * 0.5}" width="26" height="44" rx="12" fill="#D94E28" stroke="${glow}" stroke-width="2"/>
      <!-- Falling Snowflakes -->
      <g fill="#E4EFFA" opacity="0.65">
        <circle cx="${w * 0.16}" cy="${h * 0.18}" r="3.2"/><circle cx="${w * 0.28}" cy="${h * 0.26}" r="2.2"/>
        <circle cx="${w * 0.42}" cy="${h * 0.14}" r="3.6"/><circle cx="${w * 0.58}" cy="${h * 0.22}" r="2.6"/>
        <circle cx="${w * 0.72}" cy="${h * 0.16}" r="3.0"/><circle cx="${w * 0.84}" cy="${h * 0.28}" r="2.8"/>
        <circle cx="${w * 0.22}" cy="${h * 0.66}" r="2.4"/><circle cx="${w * 0.5}" cy="${h * 0.6}" r="3.2"/>
        <circle cx="${w * 0.78}" cy="${h * 0.7}" r="2.5"/>
      </g>
    `,
    palace_astrolabe: `
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.34}" fill="${glow}" opacity="0.16" filter="url(#blurLg)"/>
      <!-- Bronze Tang Armillary Sphere (浑天仪) -->
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.3}" fill="none" stroke="${glow}" stroke-width="3.2" opacity="0.8"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${minDim * 0.3}" ry="${minDim * 0.12}" fill="none" stroke="#E8B96B" stroke-width="2.4" opacity="0.72"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${minDim * 0.13}" ry="${minDim * 0.3}" fill="none" stroke="#C4873B" stroke-width="2.2" opacity="0.7"/>
      <line x1="${cx - minDim * 0.26}" y1="${cy - minDim * 0.22}" x2="${cx + minDim * 0.26}" y2="${cy + minDim * 0.22}" stroke="${glow}" stroke-width="2.2"/>
      <circle cx="${cx}" cy="${cy}" r="9" fill="#FFF0C8"/>
    `,
    palace_scroll: `
      <!-- Tang Parchment Star Chart (紫微星图) -->
      <rect x="${w * 0.14}" y="${h * 0.18}" width="${w * 0.72}" height="${h * 0.62}" rx="8" fill="#2A1E15" stroke="${glow}" stroke-opacity="0.55" stroke-width="2"/>
      <g stroke="#E06C43" stroke-width="2" opacity="0.82">
        <line x1="${w * 0.26}" y1="${h * 0.38}" x2="${w * 0.4}" y2="${h * 0.32}"/>
        <line x1="${w * 0.4}" y1="${h * 0.32}" x2="${w * 0.54}" y2="${h * 0.44}"/>
        <line x1="${w * 0.54}" y1="${h * 0.44}" x2="${w * 0.68}" y2="${h * 0.35}"/>
        <line x1="${w * 0.54}" y1="${h * 0.44}" x2="${w * 0.62}" y2="${h * 0.62}"/>
      </g>
      <g fill="#FFE4B5">
        <circle cx="${w * 0.26}" cy="${h * 0.38}" r="5"/><circle cx="${w * 0.4}" cy="${h * 0.32}" r="6"/>
        <circle cx="${w * 0.54}" cy="${h * 0.44}" r="7" fill="#FF5A4E"/><circle cx="${w * 0.68}" cy="${h * 0.35}" r="5"/>
        <circle cx="${w * 0.62}" cy="${h * 0.62}" r="5"/>
      </g>
      <rect x="${w * 0.7}" y="${h * 0.56}" width="52" height="52" rx="6" fill="#C93B2B" opacity="0.86"/>
      <text x="${w * 0.7 + 26}" y="${h * 0.56 + 34}" text-anchor="middle" fill="#FFEFE6" font-family="'PingFang SC', serif" font-size="22" font-weight="700">东宫</text>
    `,
    palace_gate: `
      <rect x="${w * 0.28}" y="${h * 0.12}" width="${w * 0.44}" height="${h * 0.74}" fill="#132234" stroke="#6E3022" stroke-width="6"/>
      <rect x="${w * 0.28}" y="${h * 0.12}" width="${w * 0.44}" height="${h * 0.74}" fill="${glow}" opacity="0.12"/>
      <!-- Figure Standing in Symmetrical Tang Doorway -->
      <circle cx="${cx}" cy="${h * 0.42}" r="${minDim * 0.08}" fill="#090B0F"/>
      <path d="M${cx - minDim * 0.16} ${h * 0.86} L${cx - minDim * 0.09} ${h * 0.49} L${cx + minDim * 0.09} ${h * 0.49} L${cx + minDim * 0.16} ${h * 0.86} Z" fill="#090B0F" stroke="${glow}" stroke-opacity="0.45" stroke-width="1.5"/>
      <line x1="${cx - minDim * 0.12}" y1="${h * 0.66}" x2="${cx + minDim * 0.08}" y2="${h * 0.72}" stroke="#C5D4E6" stroke-width="3" stroke-linecap="round"/>
    `,
    palace_portrait: `
      <circle cx="${cx}" cy="${h * 0.38}" r="${minDim * 0.26}" fill="${glow}" opacity="0.24" filter="url(#blurLg)"/>
      <circle cx="${cx}" cy="${h * 0.38}" r="${minDim * 0.14}" fill="#1E1410" stroke="${glow}" stroke-width="2"/>
      <!-- Hairpin Silhouette -->
      <line x1="${cx - minDim * 0.18}" y1="${h * 0.28}" x2="${cx + minDim * 0.18}" y2="${h * 0.25}" stroke="#E6B86A" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M${cx - minDim * 0.28} ${h * 0.86} Q${cx} ${h * 0.52} ${cx + minDim * 0.28} ${h * 0.86} Z" fill="#18222B" stroke="${glow}" stroke-opacity="0.5" stroke-width="1.8"/>
    `,

    /* ── 6. HARD SCI-FI CINEMA (EUROPA DAY 47 · 2.39:1) ── */
    scifi_ice_outpost: `
      <!-- Colossal Inverted Glacial Ceiling -->
      <polygon points="0,0 ${w},0 ${w},${h * 0.34} ${w * 0.82},${h * 0.46} ${w * 0.65},${h * 0.24} ${w * 0.46},${h * 0.48} ${w * 0.28},${h * 0.28} ${w * 0.12},${h * 0.42} 0,${h * 0.3}" fill="#133352" opacity="0.82"/>
      <polygon points="0,0 ${w},0 ${w * 0.86},${h * 0.22} ${w * 0.64},${h * 0.16} ${w * 0.44},${h * 0.36} ${w * 0.2},${h * 0.18} 0,${h * 0.25}" fill="#1E4B73" opacity="0.55"/>
      <!-- Tiny Cryo-Outpost Beacon Emphasizing Monumental Scale -->
      <circle cx="${w * 0.64}" cy="${h * 0.62}" r="42" fill="${glow}" opacity="0.28" filter="url(#blurLg)"/>
      <rect x="${w * 0.62}" y="${h * 0.6}" width="36" height="14" rx="4" fill="#DDF4FF"/>
      <circle cx="${w * 0.665}" cy="${h * 0.607}" r="4" fill="#FFAE42" filter="url(#blurSm)"/>
      <text x="${w - 52}" y="68" text-anchor="end" fill="#64D2FF" font-family="ui-monospace, monospace" font-size="16" letter-spacing="2">2.39:1 · ARRI 65 · DEPTH -18.0 KM</text>
    `,
    scifi_stage3d: `
      <!-- 3D Whitebox Perspective Viewport for Europa Trench -->
      <g stroke="#64D2FF" stroke-opacity="0.22" stroke-width="1.2">
        <line x1="0" y1="${h * 0.82}" x2="${cx}" y2="${h * 0.46}"/>
        <line x1="${w}" y1="${h * 0.82}" x2="${cx}" y2="${h * 0.46}"/>
        <line x1="${w * 0.2}" y1="${h}" x2="${cx}" y2="${h * 0.46}"/>
        <line x1="${w * 0.8}" y1="${h}" x2="${cx}" y2="${h * 0.46}"/>
        <rect x="${w * 0.26}" y="${h * 0.24}" width="${w * 0.48}" height="${h * 0.44}" fill="none" stroke-dasharray="8 6"/>
      </g>
      <!-- Wireframe Submersible Hull + Searchlight Cones -->
      <ellipse cx="${cx}" cy="${h * 0.52}" rx="68" ry="30" fill="#102942" stroke="#9EE6FF" stroke-width="2"/>
      <polygon points="${cx + 62},${h * 0.5} ${w * 0.9},${h * 0.34} ${w * 0.9},${h * 0.68}" fill="${glow}" opacity="0.16"/>
      <text x="52" y="68" fill="#64D2FF" font-family="ui-monospace, monospace" font-size="16" letter-spacing="2">3D WHITEBOX DIRECTOR · 28MM ANAMORPHIC TRACK</text>
    `,
    scifi_sub: `
      <!-- Three Volumetric Xenon Searchlight Beams Cutting Abyss -->
      <polygon points="${w * 0.34},${h * 0.48} ${w * 0.96},${h * 0.16} ${w * 0.96},${h * 0.42}" fill="${glow}" opacity="0.2" filter="url(#blurSm)"/>
      <polygon points="${w * 0.35},${h * 0.52} ${w * 0.98},${h * 0.42} ${w * 0.98},${h * 0.68}" fill="#D6F5FF" opacity="0.18" filter="url(#blurSm)"/>
      <polygon points="${w * 0.34},${h * 0.56} ${w * 0.94},${h * 0.64} ${w * 0.94},${h * 0.88}" fill="${glow}" opacity="0.14" filter="url(#blurSm)"/>
      <!-- Xuanjing-04 Titanium Submersible -->
      <rect x="${w * 0.18}" y="${h * 0.42}" width="${w * 0.18}" height="${h * 0.18}" rx="${h * 0.08}" fill="#DCE8F5" stroke="#64D2FF" stroke-width="2"/>
      <circle cx="${w * 0.33}" cy="${h * 0.51}" r="14" fill="#0A1B2E" stroke="${glow}" stroke-width="2.5"/>
      <text x="${w * 0.22}" y="${h * 0.53}" fill="#14273D" font-family="ui-monospace, monospace" font-size="16" font-weight="700">XJ-04</text>
    `,
    scifi_cockpit: `
      <ellipse cx="${cx}" cy="${cy}" rx="${minDim * 0.46}" ry="${minDim * 0.34}" fill="#0A1829" stroke="${glow}" stroke-opacity="0.5" stroke-width="2.5"/>
      <circle cx="${cx}" cy="${cy}" r="${minDim * 0.24}" fill="#112236" stroke="#64D2FF" stroke-opacity="0.4" stroke-width="1.5"/>
      <!-- Glowing Cyan Sonar Wave Reflected on Visor -->
      <path d="M${cx - minDim * 0.28} ${cy + 10} L${cx - minDim * 0.14} ${cy + 10} L${cx - minDim * 0.08} ${cy - 28} L${cx} ${cy + 34} L${cx + minDim * 0.08} ${cy - 36} L${cx + minDim * 0.15} ${cy + 10} L${cx + minDim * 0.28} ${cy + 10}" fill="none" stroke="${glow}" stroke-width="3" filter="url(#blurSm)"/>
      <text x="${cx}" y="${h * 0.2}" text-anchor="middle" fill="#7CE3FF" font-family="ui-monospace, monospace" font-size="16" letter-spacing="3">HYDROPHONE ECHO · MATCH 99.4%</text>
    `,
    scifi_abyss: `
      <ellipse cx="${cx}" cy="${h * 0.64}" rx="${w * 0.28}" ry="${h * 0.34}" fill="${glow}" opacity="0.26" filter="url(#blurLg)"/>
      <ellipse cx="${cx}" cy="${h * 0.48}" rx="${w * 0.2}" ry="${h * 0.22}" fill="#64D2FF" opacity="0.2" filter="url(#blurLg)"/>
      <!-- Monumental Geometric Monolith Gate Inside Ice Wall -->
      <rect x="${cx - w * 0.09}" y="${h * 0.18}" width="${w * 0.18}" height="${h * 0.58}" fill="#050B12" stroke="${glow}" stroke-opacity="0.72" stroke-width="2.5"/>
      <line x1="${cx}" y1="${h * 0.18}" x2="${cx}" y2="${h * 0.76}" stroke="${glow}" stroke-width="1.8" opacity="0.75"/>
      <circle cx="${w * 0.28}" cy="${h * 0.6}" r="5" fill="#E6F8FF"/>
    `,
  };

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0.25" y2="1">
      <stop offset="0%" stop-color="${c0}"/>
      <stop offset="55%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="#06090F"/>
    </linearGradient>
    <linearGradient id="innerGlow" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${c1}" stop-opacity="0.8"/>
      <stop offset="100%" stop-color="${c2}" stop-opacity="0.95"/>
    </linearGradient>
    <filter id="blurLg" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="28"/>
    </filter>
    <filter id="blurSm" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="7"/>
    </filter>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#sky)"/>
  ${motifs[motif] || motifs.tvc_headphone}
  <!-- Anamorphic cinema subtle vignette & safe frame -->
  <rect x="26" y="26" width="${w - 52}" height="${h - 52}" rx="20" fill="none" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1"/>
  <text x="48" y="${h - 44}" fill="#E6EEF9" fill-opacity="0.78" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="20" letter-spacing="2">${safeCode} · ${safeLabel}</text>
</svg>`;
}

const VALID_WORKSPACE_LENSES = new Set([
  'free_canvas',
  'image_design',
  'audio_mv',
  'short_film',
  'short_drama',
  'cinema_series',
]);

export function normalizeWorkspaceLens(raw, fallback = 'free_canvas') {
  const s = String(raw || '').trim().toLowerCase();
  if (VALID_WORKSPACE_LENSES.has(s)) return s;
  if (s === 'premium_series' || s === 'premium_drama' || s === 'cinema_film') return 'cinema_series';
  if (s === 'motion_comic') return 'short_drama';
  if (s === 'commercial' || s === 'tvc' || s === 'ad') return 'short_film';
  if (s === 'image' || s === 'poster' || s === 'design') return 'image_design';
  if (s === 'audio' || s === 'music' || s === 'mv' || s === 'podcast') return 'audio_mv';
  return VALID_WORKSPACE_LENSES.has(fallback) ? fallback : 'free_canvas';
}

const FORMAT_SPECS = {
  free_canvas: {
    label: '自由无限画布',
    tier: '自由创作档',
    defaultAspectRatio: '16:9',
    defaultTargetEpisodes: 1,
    targetRuntimeSec: 60,
    distributionChannels: [],
  },
  image_design: {
    label: '生图与视觉设计',
    tier: '视觉设计档',
    defaultAspectRatio: '1:1',
    defaultTargetEpisodes: 1,
    targetRuntimeSec: 0,
    distributionChannels: ['品牌视觉', '社媒海报', '概念设定'],
  },
  audio_mv: {
    label: '音频 / 配音 / MV',
    tier: '音频MV档',
    defaultAspectRatio: '16:9',
    defaultTargetEpisodes: 1,
    targetRuntimeSec: 90,
    distributionChannels: ['音乐视频 MV', '播客配音', '声景母带'],
  },
  short_film: {
    label: '短片 / 宣传片 / TVC',
    tier: '短片宣传档',
    defaultAspectRatio: '16:9',
    defaultTargetEpisodes: 1,
    targetRuntimeSec: 60,
    distributionChannels: ['品牌宣传片', '商业广告 TVC', 'B站 / YouTube 短片'],
  },
  short_drama: {
    label: '竖屏短剧',
    tier: '量产精品档',
    defaultAspectRatio: '9:16',
    defaultTargetEpisodes: 60,
    targetRuntimeSec: 90,
    distributionChannels: ['抖音短剧', '红果短剧', 'ReelShort 海外'],
  },
  cinema_series: {
    label: '精品长剧 / 影视剧',
    tier: '精品电影档',
    defaultAspectRatio: '16:9',
    defaultTargetEpisodes: 12,
    targetRuntimeSec: 180,
    distributionChannels: ['长视频分账剧', '精品流媒体连载', '院线样片'],
  },
  premium_series: {
    label: '精品长剧',
    tier: '精品电影档',
    defaultAspectRatio: '16:9',
    defaultTargetEpisodes: 12,
    targetRuntimeSec: 180,
    distributionChannels: ['长视频分账剧', '精品流媒体连载'],
  },
  premium_drama: {
    label: '精品长剧',
    tier: '精品电影档',
    defaultAspectRatio: '16:9',
    defaultTargetEpisodes: 12,
    targetRuntimeSec: 180,
    distributionChannels: ['长视频分账剧', '精品流媒体连载'],
  },
  cinema_film: {
    label: '院线影视',
    tier: '院线工业档',
    defaultAspectRatio: '2.39:1',
    defaultTargetEpisodes: 1,
    targetRuntimeSec: 300,
    distributionChannels: ['院线立项样片', '电影节展映', '流媒体电影'],
  },
};

function buildBlankCoverSvg({ title, formatType, aspectRatio }) {
  const safeTitle = escapeXml(String(title || '未命名项目').slice(0, 26));
  const spec = FORMAT_SPECS[formatType] || FORMAT_SPECS.free_canvas;
  const safeFormat = escapeXml(spec.label);
  const safeFormatCode = escapeXml(String(formatType || 'free_canvas').toUpperCase());
  const safeAspect = escapeXml(aspectRatio || spec.defaultAspectRatio);
  const [w, h] = getSvgDimensions(aspectRatio || spec.defaultAspectRatio);

  const cx = Math.round(w / 2);
  const cy = Math.round(h / 2);
  const titleSize = aspectRatio === '9:16' ? 40 : 48;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <defs>
    <linearGradient id="studioBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B0E14"/>
      <stop offset="55%" stop-color="#131924"/>
      <stop offset="100%" stop-color="#090C11"/>
    </linearGradient>
    <radialGradient id="studioGlow" cx="50%" cy="42%" r="55%">
      <stop offset="0%" stop-color="#0A84FF" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#0A84FF" stop-opacity="0"/>
    </radialGradient>
    <pattern id="fineGrid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#FFFFFF" stroke-opacity="0.04" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#studioBg)"/>
  <rect width="${w}" height="${h}" fill="url(#fineGrid)"/>
  <rect width="${w}" height="${h}" fill="url(#studioGlow)"/>
  <rect x="32" y="32" width="${w - 64}" height="${h - 64}" rx="20" fill="none" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1.2"/>
  <text x="64" y="88" fill="#8E9AB0" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="18" letter-spacing="2.5">AUTEUR STUDIO · ${safeFormatCode}</text>
  <text x="${w - 64}" y="88" text-anchor="end" fill="#64D2FF" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="18" letter-spacing="1.5">${safeAspect}</text>
  <text x="${cx}" y="${cy}" text-anchor="middle" fill="#F5F7FA" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', sans-serif" font-size="${titleSize}" font-weight="700" letter-spacing="-0.5">${safeTitle}</text>
  <text x="${cx}" y="${cy + 46}" text-anchor="middle" fill="#98A4B8" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif" font-size="20">${safeFormat} · ${safeAspect} · 空白工业工程</text>
  <line x1="${cx - 64}" y1="${cy + 78}" x2="${cx + 64}" y2="${cy + 78}" stroke="#0A84FF" stroke-opacity="0.55" stroke-width="2" stroke-linecap="round"/>
</svg>`;
}

function extractRealHeadingsToBreakdown(rawText, epCode = 'EP01') {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  const scenes = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const isMdSceneHeading = /^#{2,3}\s+(.+)/.exec(line);
    const isScriptHeading =
      /^(?:第[一二三四五六七八九十百0-9]+[场幕]|SC-?\d+|INT\.|EXT\.|场\s*\d+)/i.test(line);
    const heading = isMdSceneHeading
      ? isMdSceneHeading[1].trim()
      : isScriptHeading
      ? line
      : null;
    if (heading) {
      const idx = scenes.length + 1;
      scenes.push({
        id: `bd_${epCode.toLowerCase()}_${idx}`,
        sceneCode: `${epCode}-SC${String(idx).padStart(2, '0')}`,
        heading,
        cast: [],
        props: [],
        vfx: '',
        sound: '',
      });
    }
  }
  return scenes;
}

const DEFAULT_PLUGINS = [
  {
    id: 'plug_comfy_flux',
    name: '本地 ComfyUI Flux / Wan 工作流',
    kind: 'comfyui',
    method: 'POST',
    endpoint: 'http://127.0.0.1:8188/prompt',
    authHeader: '',
    enabled: false,
    description: '将任意镜头的画面/视频提示词与角色锚点直接投递到本机 ComfyUI API。',
  },
  {
    id: 'plug_custom_video_openapi',
    name: '自定义视频生成 OpenAPI（Seedance / Kling / 自建网关）',
    kind: 'openapi_video',
    method: 'POST',
    endpoint: 'https://api.example.com/v1/video/generations',
    authHeader: 'Bearer YOUR_API_KEY',
    enabled: false,
    description: '完全开放的 HTTP 适配器：填入你自己的任意生图/生视频/口型同步 OpenAPI 即可挂载成画布节点。',
  },
  {
    id: 'plug_tts_clone',
    name: '外部配音 / 声音克隆 OpenAPI（MiniMax / ElevenLabs / Fish）',
    kind: 'openapi_audio',
    method: 'POST',
    endpoint: 'https://api.example.com/v1/audio/speech',
    authHeader: 'Bearer YOUR_TTS_KEY',
    enabled: false,
    description: '将多轨时间线的角色对白实时送入外部 TTS 克隆声线并回填至 A1 音轨。',
  },
];

/**
 * Creates a 100% clean, industrial-grade empty workspace with ZERO mock characters,
 * ZERO fake scenes/shots/canvasNodes/edges/audioClips/jobs/beats/relationships.
 */
export function createBlankWorkspace(workspaceDir, opts = {}) {
  const mediaDir = path.join(workspaceDir, 'media');
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(exportsDir, { recursive: true });

  const now = new Date().toISOString();
  const workspaceLens = normalizeWorkspaceLens(opts.workspaceLens || opts.formatType, 'free_canvas');
  const formatType = FORMAT_SPECS[opts.formatType] ? opts.formatType : workspaceLens;
  const spec = FORMAT_SPECS[workspaceLens] || FORMAT_SPECS[formatType] || FORMAT_SPECS.free_canvas;
  const aspectRatio = opts.aspectRatio || spec.defaultAspectRatio;
  const projectId = opts.id || `proj-${Date.now().toString(36)}`;
  const title = String(opts.title || '').trim() || '未命名项目';
  const logline = String(opts.logline || '').trim();
  const genre = String(opts.genre || '').trim();
  const activeAgentConnector = opts.activeAgentConnector || 'agy';

  const isMultiEpisodeLens = workspaceLens === 'short_drama' || workspaceLens === 'cinema_series';
  const defaultTargetEpisodes =
    workspaceLens === 'short_drama'
      ? 60
      : workspaceLens === 'cinema_series'
      ? 12
      : 1;
  const targetEpisodes = isMultiEpisodeLens
    ? Math.max(1, Math.min(120, Number(opts.targetEpisodes) || defaultTargetEpisodes))
    : 1;
  // Always start a blank project with 1 clean episode (EP01); additional episodes are created
  // when the user uploads a multi-episode script or explicitly adds/plans episodes.
  const initialEpisodeCount = 1;

  fs.writeFileSync(
    path.join(mediaDir, 'cover.svg'),
    buildBlankCoverSvg({ title, formatType, aspectRatio }),
    'utf8'
  );

  const importedClean =
    opts.importedText && String(opts.importedText).trim()
      ? String(opts.importedText).replace(/\r\n/g, '\n').trim()
      : '';

  const episodes = [];
  for (let n = 1; n <= initialEpisodeCount; n++) {
    const code = `EP${String(n).padStart(2, '0')}`;
    const id = n === 1 ? 'ep_01' : `ep_${String(n).padStart(3, '0')}`;
    const productionTier =
      formatType === 'short_drama'
        ? n <= 10
          ? 'hook_free'
          : n <= 12
          ? 'paywall_gate'
          : 'batch_scale'
        : formatType === 'cinema_film'
        ? 'premium_cinema'
        : 'hook_free';

    const epScriptMd = n === 1 && importedClean ? importedClean : '';
    const epBreakdown =
      n === 1 && importedClean ? extractRealHeadingsToBreakdown(importedClean, code) : [];

    episodes.push({
      id,
      code,
      title: `第 ${n} 集`,
      arc: '',
      productionTier,
      reviewStatus: 'draft',
      estimatedCostUsd: 0,
      primaryLocation: '',
      logline: n === 1 ? logline : '',
      subtitleStyle: aspectRatio === '9:16' ? 'viral_vertical' : 'cinema',
      colorGrade: '',
      consistencyLock: {
        locked: false,
        characterIds: [],
        sceneIds: [],
        stylePrompt: '',
      },
      scriptMd: epScriptMd,
      breakdown: epBreakdown,
      shots: [],
      canvasNodes: [],
      canvasEdges: [],
      audioClips: [],
      updatedAt: now,
    });
  }

  return {
    project: {
      id: projectId,
      title,
      subtitle: genre ? `${spec.label} · ${genre}` : `${spec.label} · ${aspectRatio}`,
      aspectRatio,
      formatType,
      workspaceLens,
      tier: opts.tier || spec.tier,
      genre,
      styleBible: String(opts.styleBible || '').trim(),
      mode: 'copilot',
      activeAgentConnector,
      activeEpisodeId: 'ep_01',
      workspaceDir,
      coverUrl: '/media/cover.svg',
      isDemoTemplate: false,
      targetEpisodes,
      updatedAt: now,
    },
    bible: {
      logline,
      targetAudience: '',
      distributionChannels: [...spec.distributionChannels],
      episodePlanCount: targetEpisodes,
      targetRuntimeSec: spec.targetRuntimeSec,
      worldBible: logline,
      visualBible: String(opts.styleBible || '').trim(),
      colorPalette: ['#0B0E14', '#161D29', '#0A84FF'],
      complianceNotes: '',
      relationships: [],
      beats: [],
    },
    adaptations: [],
    episodes,
    assets: [],
    skills: [
      {
        id: 'ownership-guardrail',
        name: '人工锁定与外部素材守卫',
        scope: 'global',
        enabled: true,
        description: '任何批量改写或重新生成指令，必须无条件跳过 locked 镜头与资产，保护人工定稿。',
        content:
          '# Skill: 人工定稿优先原则\n\n1. ownership = locked 的镜头与资产绝对只读。\n2. ownership = external_import 的画面视为最高优先级视觉参考。\n3. 每次执行批量工具调用后，汇报跳过了哪些锁定项，并保留 Undo 快照。',
      },
    ],
    memoryMd: `# Director Memory · 《${title}》\n\n<!-- 在此记录你的视觉审美、镜头语言偏好与模型路由规则 -->\n`,
    providers: {
      llmBaseUrl: 'https://api.openai.com/v1',
      llmModel: 'gpt-4o-mini',
      llmApiKey: '',
      defaultImageModel: 'Nano Banana 3 / Edit',
      defaultVideoModel: 'Seedance 2.6 Pro',
      defaultTtsModel: 'MiniMax Speech-02',
      comfyUiUrl: 'http://127.0.0.1:8188',
      budgetCapUsd: 15.0,
    },
    plugins: structuredClone(DEFAULT_PLUGINS),
    jobs: [],
    messages: [
      {
        id: 'msg_welcome',
        role: 'assistant',
        content: `欢迎来到空白工程 **《${title}》**（${spec.label} · ${aspectRatio} · 规划 ${targetEpisodes} 集）。本工作区完全干净、零预设数据污染。\n\n你可以直接在画布空白处**双击添加节点**、手动编写剧本与角色资产，或直接向已连接的 AI Agent 下达指令，从零为你搭建完整制作流水线。`,
        traces: [
          {
            tool: 'workspace_init',
            summary: `已初始化空白工业工程《${title}》（${initialEpisodeCount} 集空白骨架，零预设资产）`,
            status: 'ok',
          },
        ],
        createdAt: now,
      },
    ],
    revision: 1,
    pendingApprovals: [],
    canUndo: false,
    canRedo: false,
  };
}

/**
 * Materializes one of the 6 industrial-grade opt-in templates via `buildTemplateSeedData`,
 * writing bespoke per-template SVG frames & cover into `media/` with zero cross-talk.
 */
export function createSeedWorkspace(rootDir, options = {}) {
  const mediaDir = path.join(rootDir, 'media');
  const exportsDir = path.join(rootDir, 'exports');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(exportsDir, { recursive: true });

  const now = new Date().toISOString();
  const hasKnownTemplate =
    Boolean(options.templateId) &&
    PROJECT_TEMPLATES.some((t) => t.id === options.templateId);
  const resolvedTemplateId = hasKnownTemplate
    ? options.templateId
    : options.id === 'changan-snow'
    ? 'tpl_premium_palace'
    : 'tpl_suspense_short';

  const blueprint = buildTemplateSeedData(resolvedTemplateId, {
    id: options.id,
    title: options.title,
    aspectRatio: options.aspectRatio,
    logline: options.logline,
    genre: options.genre,
    tier: options.tier,
    styleBible: options.styleBible,
  });

  // Write every bespoke SVG frame, asset thumbnail, 3D stage capture & cover for this template
  for (const frame of blueprint.mediaFrames || []) {
    fs.writeFileSync(path.join(mediaDir, frame.file), buildFrameSvg(frame), 'utf8');
  }

  // Handle optional imported text overlay on top of a template
  const episode = structuredClone(blueprint.episode);
  if (options.importedText && String(options.importedText).trim()) {
    const importedData = parseImportedTextToEpisode(
      options.importedText,
      'EP01',
      blueprint.providers?.defaultVideoModel || 'Seedance 2.6 Pro'
    );
    episode.scriptMd = importedData.scriptMd;
    episode.shots = importedData.shots;
    episode.canvasNodes = importedData.canvasNodes;
    episode.canvasEdges = importedData.canvasEdges;

    // Ensure imported shot preview SVGs exist using this template's own palette
    const pal = blueprint.template.palette || ['#0E1726', '#192940', '#0A84FF'];
    for (let i = 1; i <= 6; i++) {
      const fName = `shot_0${i}.svg`;
      const fPath = path.join(mediaDir, fName);
      if (!fs.existsSync(fPath)) {
        fs.writeFileSync(
          fPath,
          buildFrameSvg({
            code: `S01·0${i}`,
            sceneLabel: `IMPORTED SHOT 0${i}`,
            palette: [pal[0], pal[1], '#070A10', pal[2]],
            motif: blueprint.mediaFrames?.[0]?.motif || 'tvc_headphone',
            aspect: blueprint.projectMeta.aspectRatio,
          }),
          'utf8'
        );
      }
    }
  }

  const projectId = options.id || (resolvedTemplateId === 'tpl_suspense_short' ? 'proj_fog_harbor' : `${resolvedTemplateId}_${Date.now().toString(36).slice(-4)}`);
  const meta = blueprint.projectMeta;
  const formatType = options.formatType || meta.formatType;
  // Preserve template's own workspaceLens unless an explicit non-default formatType overrides it
  const workspaceLens = options.formatType
    ? normalizeWorkspaceLens(options.workspaceLens || options.formatType, meta.workspaceLens)
    : normalizeWorkspaceLens(meta.workspaceLens, 'short_drama');

  return {
    project: {
      id: projectId,
      title: meta.title,
      subtitle: meta.subtitle,
      aspectRatio: meta.aspectRatio,
      formatType,
      workspaceLens,
      tier: meta.tier,
      genre: meta.genre,
      styleBible: meta.styleBible,
      mode: 'copilot',
      activeAgentConnector: options.activeAgentConnector || 'agy',
      activeEpisodeId: 'ep_01',
      workspaceDir: rootDir,
      coverUrl: meta.coverUrl,
      isDemoTemplate: true,
      targetEpisodes: meta.targetEpisodes,
      updatedAt: now,
    },
    bible: blueprint.bible,
    adaptations: [],
    episodes: [episode],
    assets: blueprint.assets,
    skills: blueprint.skills,
    memoryMd: blueprint.memoryMd,
    providers: blueprint.providers,
    plugins: structuredClone(DEFAULT_PLUGINS).map((p) =>
      p.id === 'plug_tts_clone' ? p : { ...p, enabled: true }
    ),
    jobs: blueprint.jobs,
    messages: [blueprint.welcomeMessage],
    revision: 1,
    pendingApprovals: [],
    canUndo: false,
    canRedo: false,
  };
}
