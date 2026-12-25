import React, { useState } from 'react';
import { Check, Copy, ExternalLink, FolderOpen, Terminal, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';

type ClientTab = 'claude' | 'cursor' | 'codex' | 'http';

interface McpQuickConnectModalProps {
  open: boolean;
  mcpToolCount: number;
  workspaceDir?: string;
  onClose: () => void;
  onOpenFullEcosystem?: () => void;
  onToast?: (msg: string) => void;
}

export const McpQuickConnectModal: React.FC<McpQuickConnectModalProps> = ({
  open,
  mcpToolCount,
  workspaceDir = '',
  onClose,
  onOpenFullEcosystem,
  onToast,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = useState<ClientTab>('claude');
  const [copiedKey, setCopiedKey] = useState<string>('');

  if (!open) return null;

  const baseUrl =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin.replace(/5173|1420/, '4789')
      : 'http://127.0.0.1:4789';

  const snippets: Record<ClientTab, { label: string; code: string }> = {
    claude: {
      label: 'Claude Code',
      code: `claude mcp add openstudio -- node /path/to/openStudio/server/mcp-stdio.mjs\n# or add to .mcp.json:\n{\n  "mcpServers": {\n    "openstudio": {\n      "command": "node",\n      "args": ["/path/to/openStudio/server/mcp-stdio.mjs"],\n      "env": { "AUTEUR_URL": "${baseUrl}" }\n    }\n  }\n}`,
    },
    cursor: {
      label: 'Cursor / Windsurf',
      code: `// ~/.cursor/mcp.json\n{\n  "mcpServers": {\n    "openstudio": {\n      "command": "node",\n      "args": ["/path/to/openStudio/server/mcp-stdio.mjs"],\n      "env": { "AUTEUR_URL": "${baseUrl}" }\n    }\n  }\n}`,
    },
    codex: {
      label: 'Codex CLI',
      code: `# ~/.codex/config.toml\n[mcp_servers.openstudio]\ncommand = "node"\nargs = ["/path/to/openStudio/server/mcp-stdio.mjs"]\n\n[mcp_servers.openstudio.env]\nAUTEUR_URL = "${baseUrl}"`,
    },
    http: {
      label: 'HTTP / OpenAPI',
      code: `MCP Endpoint:  ${baseUrl}/mcp\nMCP Manifest:  ${baseUrl}/api/mcp/manifest\nOpenAPI Spec:  ${baseUrl}/api/openapi.json`,
    },
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onToast?.(t('已复制到剪贴板', 'Copied to clipboard'));
      window.setTimeout(() => setCopiedKey(''), 1500);
    } catch {
      onToast?.(t('复制失败', 'Copy failed'));
    }
  };

  const handleRevealWorkspace = async () => {
    if (!workspaceDir) return;
    try {
      const res = await api.revealExportPath(workspaceDir);
      if (!res?.ok) {
        onToast?.(res?.error || t('无法打开本地目录', 'Unable to reveal folder'));
      }
    } catch (err) {
      onToast?.((err as Error).message);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="MCP Quick Connect"
      data-testid="mcp-quick-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 125,
        background: 'rgba(0,0,0,0.52)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div
        className="surface-card"
        style={{
          width: '100%',
          maxWidth: 620,
          padding: 18,
          borderRadius: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
            <Terminal size={16} color="var(--accent)" />
            <span>MCP · {mcpToolCount} {t('个导演工具已就绪', 'Director Tools Live')}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} title={t('关闭', 'Close')}>
            <X size={15} />
          </button>
        </div>

        {/* Client Tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(Object.keys(snippets) as ClientTab[]).map((k) => (
            <button
              key={k}
              type="button"
              className={`btn btn-sm ${tab === k ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTab(k)}
            >
              {snippets[k].label}
            </button>
          ))}
        </div>

        {/* Code Snippet */}
        <div style={{ position: 'relative' }}>
          <pre
            className="mono"
            style={{
              margin: 0,
              padding: '12px 88px 12px 14px',
              borderRadius: 12,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-hairline)',
              fontSize: 12,
              lineHeight: 1.55,
              overflowX: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
            }}
          >
            {snippets[tab].code}
          </pre>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ position: 'absolute', top: 8, right: 8 }}
            onClick={() => void handleCopy(tab, snippets[tab].code)}
          >
            {copiedKey === tab ? <Check size={12} color="#16a34a" /> : <Copy size={12} />}
            {copiedKey === tab ? t('已复制', 'Copied') : t('复制', 'Copy')}
          </button>
        </div>

        {/* Local Git-Friendly Repo Path */}
        {workspaceDir && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 10,
              border: '1px solid var(--border-hairline)',
              background: 'var(--bg-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
              <FolderOpen size={13} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
              <span
                className="mono"
                style={{
                  fontSize: 11.5,
                  color: 'var(--ink-secondary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={workspaceDir}
              >
                {workspaceDir}
              </span>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void handleCopy('dir', workspaceDir)}
              >
                {copiedKey === 'dir' ? <Check size={11} color="#16a34a" /> : <Copy size={11} />}
                {t('路径', 'Path')}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleRevealWorkspace()}
              >
                <FolderOpen size={11} />
                {t('打开目录', 'Reveal')}
              </button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          {onOpenFullEcosystem ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                onClose();
                onOpenFullEcosystem();
              }}
            >
              <ExternalLink size={12} />
              {t('管理本机 Agent 同步', 'Manage Local Agent Sync')}
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            {t('完成', 'Done')}
          </button>
        </div>
      </div>
    </div>
  );
};
