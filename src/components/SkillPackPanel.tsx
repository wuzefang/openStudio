import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, Loader2, PackagePlus, Upload } from 'lucide-react';
import { api } from '../api';
import type { WorkspaceState } from '../types';

interface SkillPackPanelProps {
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

export const SkillPackPanel: React.FC<SkillPackPanelProps> = ({ onWorkspaceUpdated, onToast }) => {
  const [packs, setPacks] = useState<
    Array<{ id: string; name: string; category: string; description: string; skills: Array<{ id: string; name: string }> }>
  >([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState<string>('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    api
      .getSkillPacks()
      .then((res) => {
        if (res?.ok && Array.isArray(res.packs)) setPacks(res.packs);
      })
      .catch(() => {});
  }, []);

  const handleInstallPack = async (packId: string, packName: string) => {
    setBusyId(packId);
    setFeedback('');
    try {
      const res = await api.importSkillPack({ packId });
      if (res.state) onWorkspaceUpdated?.(res.state);
      const msg = `已安装 Skill 包「${packName}」（新增 ${res.added} / 更新 ${res.updated}）`;
      setFeedback(msg);
      onToast?.(msg);
    } catch (err) {
      setFeedback(`安装失败：${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const pack = await api.exportSkillPack();
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(pack.sourceProject || 'openstudio').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')}.openstudio-skill.json`;
      a.click();
      URL.revokeObjectURL(url);
      const msg = `已导出 ${pack.skills.length} 条导演 Skill 为 .openstudio-skill.json`;
      setFeedback(msg);
      onToast?.(msg);
    } catch (err) {
      setFeedback(`导出失败：${(err as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  const handleFileImport = async (evt: React.ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    evt.target.value = '';
    if (!file) return;
    setBusyId('file');
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const res = await api.importSkillPack(parsed);
      if (res.state) onWorkspaceUpdated?.(res.state);
      const msg = `已导入外部 Skill 包（新增 ${res.added} / 更新 ${res.updated}）`;
      setFeedback(msg);
      onToast?.(msg);
    } catch (err) {
      setFeedback(`导入失败：${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 6 }}>
            <PackagePlus size={15} color="var(--accent)" />
            导演工作流 Skill 包 · 一键分享与复用
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
            将团队验证过的拆镜规则、轴线铁律与控本路由策略打包为 <code>.openstudio-skill.json</code> 跨项目复用。
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.openstudio-skill.json"
            style={{ display: 'none' }}
            onChange={(e) => void handleFileImport(e)}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busyId === 'file'}
            onClick={() => fileRef.current?.click()}
          >
            {busyId === 'file' ? <Loader2 size={12} className="studio-spin" /> : <Upload size={12} />}
            导入 Skill 包
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            {exporting ? <Loader2 size={12} className="studio-spin" /> : <Download size={12} />}
            导出当前 Skills
          </button>
        </div>
      </div>

      {packs.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
          {packs.map((p) => (
            <div
              key={p.id}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 12.5 }}>{p.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', lineHeight: 1.45, flex: 1 }}>
                {p.description}
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ alignSelf: 'flex-start' }}
                disabled={busyId === p.id}
                onClick={() => void handleInstallPack(p.id, p.name)}
              >
                {busyId === p.id ? <Loader2 size={12} className="studio-spin" /> : <PackagePlus size={12} />}
                一键装入工程
              </button>
            </div>
          ))}
        </div>
      )}

      {feedback && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--status-edited)' }}>
          <Check size={13} />
          <span>{feedback}</span>
        </div>
      )}
    </div>
  );
};
