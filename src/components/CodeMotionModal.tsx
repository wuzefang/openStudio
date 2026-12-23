import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clapperboard,
  Code2,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Tag,
  Trash2,
  UserSquare2,
  X,
  Zap,
} from 'lucide-react';
import { AppleSelect } from './AppleSelect';

export type CodeMotionTemplateId =
  | 'title_card'
  | 'lower_third'
  | 'stat_bars'
  | 'product_callout';

export interface CodeMotionItem {
  label: string;
  value: string;
}

export interface CodeMotionRenderResult {
  ok?: boolean;
  svgUrl?: string;
  mp4Url?: string;
  previewUrl?: string;
}

export interface CodeMotionModalProps {
  open: boolean;
  aspectRatio: string;
  onClose: () => void;
  onRenderMotion: (payload: {
    template: CodeMotionTemplateId;
    title: string;
    subtitle: string;
    items: Array<{ label: string; value: string }>;
    accentColor: string;
    durationSec: number;
  }) => Promise<CodeMotionRenderResult>;
}

interface TemplatePreset {
  id: CodeMotionTemplateId;
  name: string;
  shortDesc: string;
  defaultTitle: string;
  defaultSubtitle: string;
  defaultAccent: string;
  defaultDuration: number;
  defaultItems: CodeMotionItem[];
  showItems: boolean;
}

const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: 'title_card',
    name: '电影片头字卡',
    shortDesc: '极简高对比电影标题 + 副标题 + 时间码角标',
    defaultTitle: 'EPISODE 01 · 雾港回声',
    defaultSubtitle: 'A LOCAL-FIRST AI CINEMA PRODUCTION',
    defaultAccent: '#0071e3',
    defaultDuration: 3.5,
    defaultItems: [
      { label: 'DIRECTOR CUT', value: '4K MASTER' },
      { label: 'AUDIO', value: 'STEREO 48KHZ' },
    ],
    showItems: true,
  },
  {
    id: 'lower_third',
    name: '人物名牌 Lower-Third',
    shortDesc: '纪录片 / 访谈 / 商业片左下角毛玻璃名牌条',
    defaultTitle: '林知夏 · Lin Zhixia',
    defaultSubtitle: '海事声学调查员 · 首席音频分析师',
    defaultAccent: '#0ea5e9',
    defaultDuration: 3.5,
    defaultItems: [{ label: 'LOCATION', value: '东海雾港 3 号栈桥' }],
    showItems: true,
  },
  {
    id: 'stat_bars',
    name: '数据柱状图解',
    shortDesc: '零文字乱码的 Keynote 级数据对比柱状图',
    defaultTitle: '2026 本地制作效率对比',
    defaultSubtitle: '单集从脚本到粗剪定稿耗时下降 78%',
    defaultAccent: '#10b981',
    defaultDuration: 4.5,
    defaultItems: [
      { label: '草稿预演速度', value: '96%' },
      { label: '字幕零错字率', value: '100%' },
      { label: '实拍素材复用', value: '82%' },
      { label: '单集成本节省', value: '74%' },
    ],
    showItems: true,
  },
  {
    id: 'product_callout',
    name: '商业产品卖点条',
    shortDesc: 'TVC / 发布会高转化卖点参数卡片矩阵',
    defaultTitle: 'AUTEUR STUDIO 4.0',
    defaultSubtitle: '零抽成 · 本地优先影视工作站',
    defaultAccent: '#f59e0b',
    defaultDuration: 3.5,
    defaultItems: [
      { label: '草稿预演', value: '2 秒出片' },
      { label: '矢量动效', value: '0 乱码' },
      { label: '工程导出', value: '剪映 / FCP' },
    ],
    showItems: true,
  },
];

const ACCENT_SWATCHES = [
  { hex: '#0071e3', label: 'Apple Blue' },
  { hex: '#0ea5e9', label: 'Sky Cyan' },
  { hex: '#10b981', label: 'Emerald' },
  { hex: '#f59e0b', label: 'Cinema Amber' },
  { hex: '#ef4444', label: 'Signal Red' },
  { hex: '#8b5cf6', label: 'Studio Violet' },
  { hex: '#e4e4e7', label: 'Pure Silver' },
];

const DURATION_OPTIONS = [
  { value: '2.5', label: '2.5 秒 · 极速' },
  { value: '3.5', label: '3.5 秒 · 标准' },
  { value: '4.5', label: '4.5 秒 · 图解' },
  { value: '6', label: '6.0 秒 · 展示' },
];

function parseCanvasDimensions(aspectRatio: string): { w: number; h: number; isVertical: boolean } {
  const raw = String(aspectRatio || '16:9').trim();
  if (raw.includes('9:16')) return { w: 720, h: 1280, isVertical: true };
  if (raw.includes('1:1')) return { w: 1080, h: 1080, isVertical: false };
  if (raw.includes('4:3')) return { w: 1200, h: 900, isVertical: false };
  if (raw.includes('3:4')) return { w: 900, h: 1200, isVertical: true };
  if (raw.includes('21:9')) return { w: 1440, h: 616, isVertical: false };
  return { w: 1280, h: 720, isVertical: false };
}

function parseNumericPercent(rawVal: string, fallbackIndex: number): number {
  const m = String(rawVal || '').match(/(\d+(?:\.\d+)?)/);
  if (!m) return Math.max(28, 92 - fallbackIndex * 14);
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return 30;
  if (num <= 100) return Math.max(8, Math.min(100, num));
  return 88;
}

function getTemplateIcon(id: CodeMotionTemplateId) {
  switch (id) {
    case 'title_card':
      return <Clapperboard size={14} />;
    case 'lower_third':
      return <UserSquare2 size={14} />;
    case 'stat_bars':
      return <BarChart3 size={14} />;
    case 'product_callout':
      return <Tag size={14} />;
  }
}

export const CodeMotionModal: React.FC<CodeMotionModalProps> = ({
  open,
  aspectRatio,
  onClose,
  onRenderMotion,
}) => {
  const [template, setTemplate] = useState<CodeMotionTemplateId>('title_card');
  const [title, setTitle] = useState(TEMPLATE_PRESETS[0].defaultTitle);
  const [subtitle, setSubtitle] = useState(TEMPLATE_PRESETS[0].defaultSubtitle);
  const [items, setItems] = useState<CodeMotionItem[]>(TEMPLATE_PRESETS[0].defaultItems);
  const [accentColor, setAccentColor] = useState(TEMPLATE_PRESETS[0].defaultAccent);
  const [durationSec, setDurationSec] = useState<number>(TEMPLATE_PRESETS[0].defaultDuration);

  const [rendering, setRendering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [renderResult, setRenderResult] = useState<CodeMotionRenderResult | null>(null);

  const dims = useMemo(() => parseCanvasDimensions(aspectRatio), [aspectRatio]);

  // Escape dismissal (AppleSelect stops propagation on Escape when its menu is open)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !rendering) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, rendering, onClose]);

  const applyPreset = (nextId: CodeMotionTemplateId) => {
    const preset = TEMPLATE_PRESETS.find((p) => p.id === nextId) || TEMPLATE_PRESETS[0];
    setTemplate(preset.id);
    setTitle(preset.defaultTitle);
    setSubtitle(preset.defaultSubtitle);
    setItems(preset.defaultItems.map((it) => ({ ...it })));
    setAccentColor(preset.defaultAccent);
    setDurationSec(preset.defaultDuration);
    setRenderResult(null);
    setErrorMsg(null);
  };

  const updateItem = (idx: number, field: 'label' | 'value', val: string) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: val } : it)));
    setRenderResult(null);
  };

  const addItem = () => {
    if (items.length >= 6) return;
    setItems((prev) => [...prev, { label: `要点 ${prev.length + 1}`, value: '85%' }]);
    setRenderResult(null);
  };

  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setRenderResult(null);
  };

  const handleRender = async () => {
    if (rendering) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('请输入主标题文案');
      return;
    }
    setRendering(true);
    setErrorMsg(null);
    try {
      const cleanedItems = items
        .map((it) => ({ label: it.label.trim(), value: it.value.trim() }))
        .filter((it) => it.label || it.value);
      const res = await onRenderMotion({
        template,
        title: cleanTitle,
        subtitle: subtitle.trim(),
        items: cleanedItems,
        accentColor: accentColor.trim() || '#0071e3',
        durationSec,
      });
      setRenderResult(res || { ok: true });
    } catch (err) {
      setErrorMsg((err as Error).message || '本地 FFmpeg 动效渲染失败，请重试');
    } finally {
      setRendering(false);
    }
  };

  const renderLiveSvg = () => {
    const { w, h, isVertical } = dims;
    const safeTitle = title.trim() || 'UNTITLED MOTION CARD';
    const safeSubtitle = subtitle.trim();
    const safeAccent = /^#[0-9a-fA-F]{3,8}$/.test(accentColor.trim())
      ? accentColor.trim()
      : '#0071e3';
    const cleanItems = items.filter((it) => it.label.trim() || it.value.trim());
    const fontFamily =
      "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', 'Segoe UI', sans-serif";
    const monoFamily = "'SF Mono', 'JetBrains Mono', ui-monospace, Menlo, monospace";

    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        xmlns="http://www.w3.org/2000/svg"
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          borderRadius: 12,
        }}
      >
        <defs>
          <linearGradient id="cm-bg-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0a0c12" />
            <stop offset="55%" stopColor="#121520" />
            <stop offset="100%" stopColor="#090b10" />
          </linearGradient>
          <radialGradient id="cm-accent-glow" cx="50%" cy="35%" r="65%">
            <stop offset="0%" stopColor={safeAccent} stopOpacity="0.26" />
            <stop offset="100%" stopColor={safeAccent} stopOpacity="0" />
          </radialGradient>
          <linearGradient id="cm-bar-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={safeAccent} />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.88" />
          </linearGradient>
          <pattern id="cm-grid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path
              d="M 48 0 L 0 0 0 48"
              fill="none"
              stroke="rgba(255,255,255,0.035)"
              strokeWidth="1"
            />
          </pattern>
        </defs>

        {/* Cinema Studio Backdrop */}
        <rect width={w} height={h} fill="url(#cm-bg-grad)" />
        <rect width={w} height={h} fill="url(#cm-grid)" />
        <rect width={w} height={h} fill="url(#cm-accent-glow)" />

        {/* Subtle Safe-Frame Corner Ticks */}
        <g stroke="rgba(255,255,255,0.18)" strokeWidth="2" fill="none">
          <path d={`M 36 58 L 36 36 L 58 36`} />
          <path d={`M ${w - 58} 36 L ${w - 36} 36 L ${w - 36} 58`} />
          <path d={`M 36 ${h - 58} L 36 ${h - 36} L 58 ${h - 36}`} />
          <path d={`M ${w - 58} ${h - 36} L ${w - 36} ${h - 36} L ${w - 36} ${h - 58}`} />
        </g>

        {/* Template 1: Cinema Title Card */}
        {template === 'title_card' && (
          <g>
            <rect
              x={w / 2 - 44}
              y={h * 0.36}
              width="88"
              height="4"
              rx="2"
              fill={safeAccent}
            />
            <text
              x={w / 2}
              y={h * 0.48}
              textAnchor="middle"
              fill="#f8fafc"
              fontFamily={fontFamily}
              fontWeight="700"
              fontSize={isVertical ? 54 : 68}
              letterSpacing="-1"
            >
              {safeTitle}
            </text>
            {safeSubtitle && (
              <text
                x={w / 2}
                y={h * 0.56}
                textAnchor="middle"
                fill="rgba(226,232,240,0.74)"
                fontFamily={monoFamily}
                fontWeight="500"
                fontSize={isVertical ? 20 : 22}
                letterSpacing="4"
              >
                {safeSubtitle}
              </text>
            )}
            {cleanItems.length > 0 && (
              <g transform={`translate(0, ${h * 0.72})`}>
                {cleanItems.slice(0, 3).map((it, idx, arr) => {
                  const span = isVertical ? 200 : 260;
                  const startX = w / 2 - ((arr.length - 1) * span) / 2;
                  const cx = startX + idx * span;
                  return (
                    <g key={idx}>
                      <text
                        x={cx}
                        y={0}
                        textAnchor="middle"
                        fill={safeAccent}
                        fontFamily={monoFamily}
                        fontSize="14"
                        fontWeight="700"
                        letterSpacing="2"
                      >
                        {it.label}
                      </text>
                      <text
                        x={cx}
                        y={24}
                        textAnchor="middle"
                        fill="rgba(241,245,249,0.85)"
                        fontFamily={fontFamily}
                        fontSize="17"
                        fontWeight="600"
                      >
                        {it.value}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}
            <text
              x={w - 52}
              y={h - 48}
              textAnchor="end"
              fill="rgba(255,255,255,0.4)"
              fontFamily={monoFamily}
              fontSize="14"
            >
              {`${durationSec.toFixed(1)}S · VECTOR 0-HALLUCINATION`}
            </text>
          </g>
        )}

        {/* Template 2: Lower-Third Speaker Plate */}
        {template === 'lower_third' && (
          <g>
            {/* Subtle safe-area guide horizon */}
            <line
              x1="56"
              y1={h * 0.66}
              x2={w - 56}
              y2={h * 0.66}
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="6 6"
            />
            <g transform={`translate(${isVertical ? 48 : 72}, ${h - (isVertical ? 290 : 210)})`}>
              <rect
                x="0"
                y="0"
                width={isVertical ? w - 96 : Math.min(760, w - 160)}
                height={cleanItems[0] ? 156 : 124}
                rx="18"
                fill="rgba(16, 18, 26, 0.88)"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1.5"
              />
              <rect x="0" y="18" width="7" height={cleanItems[0] ? 120 : 88} rx="3.5" fill={safeAccent} />
              <text
                x="34"
                y="58"
                fill="#ffffff"
                fontFamily={fontFamily}
                fontWeight="700"
                fontSize={isVertical ? 34 : 40}
              >
                {safeTitle}
              </text>
              {safeSubtitle && (
                <text
                  x="34"
                  y="96"
                  fill="rgba(226,232,240,0.82)"
                  fontFamily={fontFamily}
                  fontWeight="500"
                  fontSize={isVertical ? 20 : 22}
                >
                  {safeSubtitle}
                </text>
              )}
              {cleanItems[0] && (
                <g transform="translate(34, 114)">
                  <rect
                    x="0"
                    y="0"
                    width="112"
                    height="24"
                    rx="6"
                    fill={safeAccent}
                    fillOpacity="0.22"
                  />
                  <text
                    x="10"
                    y="16"
                    fill={safeAccent}
                    fontFamily={monoFamily}
                    fontSize="12"
                    fontWeight="700"
                  >
                    {cleanItems[0].label.slice(0, 12)}
                  </text>
                  <text
                    x="124"
                    y="17"
                    fill="rgba(241,245,249,0.75)"
                    fontFamily={fontFamily}
                    fontSize="15"
                  >
                    {cleanItems[0].value}
                  </text>
                </g>
              )}
            </g>
          </g>
        )}

        {/* Template 3: Crisp Data Stat Bars */}
        {template === 'stat_bars' && (
          <g>
            <text
              x={isVertical ? 56 : 84}
              y={isVertical ? 150 : 124}
              fill="#f8fafc"
              fontFamily={fontFamily}
              fontWeight="700"
              fontSize={isVertical ? 40 : 48}
            >
              {safeTitle}
            </text>
            {safeSubtitle && (
              <text
                x={isVertical ? 56 : 84}
                y={isVertical ? 196 : 166}
                fill="rgba(203,213,225,0.78)"
                fontFamily={fontFamily}
                fontWeight="500"
                fontSize={isVertical ? 21 : 22}
              >
                {safeSubtitle}
              </text>
            )}
            <rect
              x={isVertical ? 56 : 84}
              y={isVertical ? 222 : 190}
              width="72"
              height="4"
              rx="2"
              fill={safeAccent}
            />

            {(cleanItems.length > 0
              ? cleanItems
              : [{ label: '指标示例', value: '90%' }]
            )
              .slice(0, 5)
              .map((it, idx) => {
                const startY = isVertical ? 290 : 244;
                const rowGap = isVertical ? 148 : 88;
                const y = startY + idx * rowGap;
                const padX = isVertical ? 56 : 84;
                const barMaxW = w - padX * 2;
                const pct = parseNumericPercent(it.value, idx);
                const barW = Math.max(48, (barMaxW * pct) / 100);

                return (
                  <g key={idx} transform={`translate(${padX}, ${y})`}>
                    <text
                      x="0"
                      y="0"
                      fill="#f1f5f9"
                      fontFamily={fontFamily}
                      fontWeight="600"
                      fontSize={isVertical ? 24 : 22}
                    >
                      {it.label || `数据项 ${idx + 1}`}
                    </text>
                    <text
                      x={barMaxW}
                      y="0"
                      textAnchor="end"
                      fill={safeAccent}
                      fontFamily={monoFamily}
                      fontWeight="700"
                      fontSize={isVertical ? 26 : 24}
                    >
                      {it.value}
                    </text>
                    <rect
                      x="0"
                      y="18"
                      width={barMaxW}
                      height={isVertical ? 28 : 24}
                      rx="12"
                      fill="rgba(255,255,255,0.08)"
                    />
                    <rect
                      x="0"
                      y="18"
                      width={barW}
                      height={isVertical ? 28 : 24}
                      rx="12"
                      fill="url(#cm-bar-grad)"
                    />
                  </g>
                );
              })}
          </g>
        )}

        {/* Template 4: Commercial Product Callout */}
        {template === 'product_callout' && (
          <g>
            <rect
              x={w / 2 - 96}
              y={isVertical ? 140 : 88}
              width="192"
              height="32"
              rx="16"
              fill={safeAccent}
              fillOpacity="0.18"
              stroke={safeAccent}
              strokeWidth="1.2"
            />
            <text
              x={w / 2}
              y={isVertical ? 161 : 109}
              textAnchor="middle"
              fill={safeAccent}
              fontFamily={monoFamily}
              fontSize="14"
              fontWeight="700"
              letterSpacing="2"
            >
              KEY HIGHLIGHTS
            </text>
            <text
              x={w / 2}
              y={isVertical ? 248 : 196}
              textAnchor="middle"
              fill="#ffffff"
              fontFamily={fontFamily}
              fontWeight="800"
              fontSize={isVertical ? 48 : 60}
              letterSpacing="-1"
            >
              {safeTitle}
            </text>
            {safeSubtitle && (
              <text
                x={w / 2}
                y={isVertical ? 298 : 244}
                textAnchor="middle"
                fill="rgba(226,232,240,0.78)"
                fontFamily={fontFamily}
                fontSize={isVertical ? 24 : 25}
              >
                {safeSubtitle}
              </text>
            )}

            {(() => {
              const cards = (cleanItems.length > 0
                ? cleanItems
                : [{ label: '核心卖点', value: '精准直出' }]
              ).slice(0, 4);
              const padX = isVertical ? 56 : 80;
              if (isVertical) {
                const cardW = w - padX * 2;
                const cardH = 148;
                const gapY = 24;
                const startY = 380;
                return cards.map((it, idx) => (
                  <g key={idx} transform={`translate(${padX}, ${startY + idx * (cardH + gapY)})`}>
                    <rect
                      width={cardW}
                      height={cardH}
                      rx="22"
                      fill="rgba(255,255,255,0.05)"
                      stroke="rgba(255,255,255,0.14)"
                      strokeWidth="1.5"
                    />
                    <rect x="24" y="28" width="6" height="92" rx="3" fill={safeAccent} />
                    <text
                      x="50"
                      y="64"
                      fill="rgba(203,213,225,0.78)"
                      fontFamily={fontFamily}
                      fontSize="22"
                      fontWeight="500"
                    >
                      {it.label}
                    </text>
                    <text
                      x="50"
                      y="112"
                      fill="#ffffff"
                      fontFamily={fontFamily}
                      fontSize="36"
                      fontWeight="700"
                    >
                      {it.value}
                    </text>
                  </g>
                ));
              }

              const gapX = 22;
              const cardW = (w - padX * 2 - gapX * (cards.length - 1)) / cards.length;
              const cardH = 220;
              const startY = 326;
              return cards.map((it, idx) => (
                <g key={idx} transform={`translate(${padX + idx * (cardW + gapX)}, ${startY})`}>
                  <rect
                    width={cardW}
                    height={cardH}
                    rx="22"
                    fill="rgba(255,255,255,0.05)"
                    stroke="rgba(255,255,255,0.14)"
                    strokeWidth="1.5"
                  />
                  <text
                    x="28"
                    y="48"
                    fill={safeAccent}
                    fontFamily={monoFamily}
                    fontSize="16"
                    fontWeight="700"
                  >
                    {`0${idx + 1}`}
                  </text>
                  <text
                    x="28"
                    y="112"
                    fill="#ffffff"
                    fontFamily={fontFamily}
                    fontSize={cards.length >= 4 ? 28 : 34}
                    fontWeight="700"
                  >
                    {it.value}
                  </text>
                  <text
                    x="28"
                    y="156"
                    fill="rgba(203,213,225,0.78)"
                    fontFamily={fontFamily}
                    fontSize="20"
                    fontWeight="500"
                  >
                    {it.label}
                  </text>
                  <rect x="28" y="184" width="48" height="4" rx="2" fill={safeAccent} />
                </g>
              ));
            })()}
          </g>
        )}
      </svg>
    );
  };

  if (!open) return null;

  const modalContent = (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="代码动效字卡工坊"
      style={{ zIndex: 95 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !rendering) {
          onClose();
        }
      }}
    >
      <div
        style={{
          width: 1040,
          maxWidth: '96vw',
          maxHeight: '92vh',
          borderRadius: 22,
          background: 'var(--bg-surface)',
          color: 'var(--ink-primary)',
          border: '1px solid var(--border-strong)',
          boxShadow: 'var(--shadow-float)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            background: 'var(--bg-surface-2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 9,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Code2 size={16} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>Code-to-Video 零幻觉代码动效工坊</span>
                <span className="runtime-pill mono">{aspectRatio || '16:9'}</span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                实时精准 SVG 排版预览 · 杜绝 AI 文字乱码 · 本机 FFmpeg 直接渲染 MP4 并送上画布
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={rendering}
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body Split: Left Controls / Right Live Preview */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(340px, 410px) minmax(0, 1fr)',
            minHeight: 0,
            flex: 1,
            overflow: 'hidden',
          }}
        >
          {/* Left Form Column */}
          <div
            style={{
              padding: 18,
              borderRight: '1px solid var(--border-hairline)',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {/* Template Preset 2x2 Card Grid */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                动效模板预设
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {TEMPLATE_PRESETS.map((preset) => {
                  const active = template === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.shortDesc}
                      disabled={rendering}
                      onClick={() => applyPreset(preset.id)}
                      style={{
                        padding: '7px 9px',
                        borderRadius: 10,
                        border: active
                          ? '1.5px solid var(--accent)'
                          : '1px solid var(--border-hairline)',
                        background: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                        color: active ? 'var(--accent)' : 'var(--ink-primary)',
                        fontSize: 12,
                        fontWeight: active ? 600 : 500,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      {getTemplateIcon(preset.id)}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {preset.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Title & Subtitle */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                主标题（100% 精准矢量排版）
              </label>
              <input
                type="text"
                className="apple-input"
                value={title}
                disabled={rendering}
                placeholder="输入精准中文 / 英文主标题…"
                onChange={(e) => {
                  setTitle(e.target.value);
                  setRenderResult(null);
                }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                副标题 / 说明行
              </label>
              <input
                type="text"
                className="apple-input"
                value={subtitle}
                disabled={rendering}
                placeholder="输入副标题、职位头衔或 Slogan…"
                onChange={(e) => {
                  setSubtitle(e.target.value);
                  setRenderResult(null);
                }}
              />
            </div>

            {/* Dynamic Key/Value Items */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  {template === 'stat_bars'
                    ? '数据柱状条目（标签 + 数值）'
                    : template === 'product_callout'
                      ? '卖点卡片条目（卖点名 + 强调值）'
                      : '附加标签条目（可选）'}
                </label>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={rendering || items.length >= 6}
                  onClick={addItem}
                >
                  <Plus size={12} />
                  添加条目
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {items.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr auto',
                      gap: 6,
                      alignItems: 'center',
                    }}
                  >
                    <input
                      type="text"
                      className="apple-input"
                      style={{ height: 30, fontSize: 12 }}
                      value={item.label}
                      disabled={rendering}
                      placeholder="标签名"
                      onChange={(e) => updateItem(idx, 'label', e.target.value)}
                    />
                    <input
                      type="text"
                      className="apple-input mono"
                      style={{ height: 30, fontSize: 12 }}
                      value={item.value}
                      disabled={rendering}
                      placeholder="数值 / 卖点"
                      onChange={(e) => updateItem(idx, 'value', e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost btn-sm"
                      disabled={rendering}
                      aria-label="删除条目"
                      onClick={() => removeItem(idx)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Accent Color & Duration */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 168px', gap: 10 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  主题强调色
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {ACCENT_SWATCHES.map((sw) => {
                    const selected = accentColor.toLowerCase() === sw.hex.toLowerCase();
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        title={sw.label}
                        disabled={rendering}
                        onClick={() => {
                          setAccentColor(sw.hex);
                          setRenderResult(null);
                        }}
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: '50%',
                          background: sw.hex,
                          border: selected
                            ? '2px solid var(--ink-primary)'
                            : '1px solid rgba(128,128,128,0.3)',
                          cursor: 'pointer',
                          padding: 0,
                          transform: selected ? 'scale(1.12)' : 'none',
                          transition: 'transform 120ms ease',
                        }}
                      />
                    );
                  })}
                  <input
                    type="text"
                    className="apple-input mono"
                    style={{ width: 82, height: 26, fontSize: 11.5, padding: '0 7px' }}
                    value={accentColor}
                    disabled={rendering}
                    onChange={(e) => {
                      setAccentColor(e.target.value);
                      setRenderResult(null);
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  MP4 时长
                </label>
                <AppleSelect
                  value={String(durationSec)}
                  options={DURATION_OPTIONS}
                  disabled={rendering}
                  menuMinWidth={168}
                  onChange={(val) => {
                    setDurationSec(Number(val) || 3.5);
                    setRenderResult(null);
                  }}
                  style={{ width: '100%', minWidth: 156 }}
                />
              </div>
            </div>

            {errorMsg && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: 'var(--danger-bg)',
                  color: 'var(--danger)',
                  fontSize: 12,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <AlertCircle size={14} />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Right Live SVG / Rendered MP4 Preview Column */}
          <div
            style={{
              padding: 20,
              background: 'var(--bg-canvas)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              minHeight: 0,
              overflow: 'auto',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600 }}>
                <Sparkles size={14} color="var(--accent)" />
                <span>
                  {renderResult?.mp4Url ? 'FFmpeg 实机渲染成片预览' : '实时零幻觉矢量预览 (SVG)'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="runtime-pill mono">
                  {dims.w}×{dims.h} · {durationSec.toFixed(1)}s
                </span>
                {renderResult && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setRenderResult(null)}
                  >
                    <RotateCcw size={11} />
                    返回矢量预览
                  </button>
                )}
              </div>
            </div>

            {/* Viewport Container */}
            <div
              style={{
                flex: 1,
                minHeight: 300,
                borderRadius: 16,
                background: '#08090d',
                border: '1px solid var(--border-hairline)',
                padding: 16,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: dims.isVertical ? 'auto' : '100%',
                  height: dims.isVertical ? '100%' : 'auto',
                  maxHeight: 420,
                  maxWidth: '100%',
                  aspectRatio: `${dims.w} / ${dims.h}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 16px 40px rgba(0,0,0,0.45)',
                  borderRadius: 12,
                  overflow: 'hidden',
                }}
              >
                {renderResult?.mp4Url ? (
                  <video
                    src={renderResult.mp4Url}
                    controls
                    autoPlay
                    loop
                    muted
                    playsInline
                    style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                  />
                ) : (
                  renderLiveSvg()
                )}
              </div>
            </div>

            {renderResult && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 12,
                  background: 'var(--status-edited-bg)',
                  color: 'var(--status-edited)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={15} />
                  已通过本机 FFmpeg 渲染 MP4 并送上当前导演画布！
                </span>
                <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
                  返回画布查看
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--border-hairline)',
            background: 'var(--bg-surface-2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--ink-tertiary)' }}>
            渲染成本 $0 · 100% 本地矢量生成 + FFmpeg H.264 编码，无 AI 错别字风险
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className="btn" disabled={rendering} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={rendering || !title.trim()}
              onClick={() => void handleRender()}
            >
              {rendering ? <Loader2 size={14} className="mp-spin" /> : <Zap size={14} />}
              {rendering ? '正在本机 FFmpeg 渲染 MP4…' : '本地 FFmpeg 渲染 MP4 并送上画布'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};

export default CodeMotionModal;
