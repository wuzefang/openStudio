/**
 * Auteur 3.0 — Auto-Derived OpenAPI 3.1 & MCP Manifest Registry (`openapi.mjs`)
 *
 * Strictly derives all MCP tools and OpenAPI 3.1 operation schemas directly from
 * `COMMAND_CATALOG` in `commandService.mjs` — ZERO phantom or unimplemented tools.
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 */

import { COMMAND_CATALOG } from './commandService.mjs';
import {
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_INFO,
  MCP_RESOURCES,
  buildClientSetupConfigs,
} from './mcpProtocol.mjs';

export function buildMcpManifest(port = 4789, projectRoot, { authToken = '' } = {}) {
  const safePort = Number(port) || 4789;
  const manifest = {
    protocolVersion: MCP_PROTOCOL_VERSION,
    endpoint: `http://127.0.0.1:${safePort}/mcp`,
    legacyRpcEndpoint: `http://127.0.0.1:${safePort}/api/mcp/rpc`,
    openApiUrl: `http://127.0.0.1:${safePort}/api/openapi.json`,
    serverInfo: {
      ...MCP_SERVER_INFO,
      description:
        'Universal local-first AIGC Creation OS (Images, Audio/MV, Short Films/TVC, Short Dramas & Cinema Series) with strict Agent + Human Parity governance.',
    },
    toolCount: COMMAND_CATALOG.length,
    tools: COMMAND_CATALOG.map((cmd) => ({
      name: cmd.name,
      stage: cmd.stage,
      category: cmd.category,
      mutates: cmd.mutates,
      incursCost: cmd.incursCost,
      description: cmd.description,
      inputSchema: cmd.inputSchema,
    })),
    resources: MCP_RESOURCES.map((r) => ({ ...r })),
  };

  if (projectRoot) {
    manifest.clientConfigs = buildClientSetupConfigs(safePort, projectRoot, { authToken });
  }
  return manifest;
}

export function buildOpenApiSpec(port = 4789) {
  const safePort = Number(port) || 4789;

  const paths = {
    '/mcp': {
      post: {
        operationId: 'mcpJsonRpc',
        tags: ['MCP 2025-03-26'],
        summary: 'Standard MCP 2025-03-26 Streamable HTTP JSON-RPC 2.0 endpoint',
        description:
          'Supports initialize, notifications/initialized, ping, tools/list, tools/call, resources/list, and resources/read.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/McpJsonRpcRequest' },
            },
          },
        },
        responses: {
          200: {
            description: 'JSON-RPC 2.0 response payload',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/McpJsonRpcResponse' },
              },
            },
          },
          202: { description: 'Notification accepted (empty body)' },
        },
      },
    },
    '/api/mcp/manifest': {
      get: {
        operationId: 'getMcpManifest',
        tags: ['MCP 2025-03-26'],
        summary: `Inspect MCP server manifest (${COMMAND_CATALOG.length} live tools & ${MCP_RESOURCES.length} resources)`,
        responses: { 200: { description: 'MCP manifest JSON' } },
      },
    },
    '/api/mcp/rpc': {
      post: {
        operationId: 'mcpLegacyRpc',
        tags: ['MCP 2025-03-26'],
        summary: 'Backward-compatible alias to /mcp JSON-RPC 2.0 endpoint',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/McpJsonRpcRequest' },
            },
          },
        },
        responses: { 200: { description: 'JSON-RPC 2.0 response' } },
      },
    },
    '/api/command': {
      post: {
        operationId: 'executeUnifiedCommand',
        tags: ['Control Plane'],
        summary: 'Execute any unified control-plane command with actor & revision governance',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['tool'],
                properties: {
                  tool: {
                    type: 'string',
                    enum: COMMAND_CATALOG.map((c) => c.name),
                  },
                  args: { type: 'object', additionalProperties: true },
                  actor: { type: 'string', enum: ['human', 'agent', 'mcp', 'cli'] },
                  expectedRevision: { type: 'number' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Structured command receipt or pendingApproval object',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CommandResult' },
              },
            },
          },
        },
      },
    },
    '/api/workspace': {
      get: {
        operationId: 'getWorkspaceState',
        tags: ['Workspace'],
        summary: 'Read full active workspace state (project, revision, mode, episodes, canvas, assets, jobs, pendingApprovals)',
        responses: { 200: { description: 'WorkspaceState JSON' } },
      },
    },
    '/api/projects': {
      get: {
        operationId: 'listProjects',
        tags: ['Workspace'],
        summary: 'List all local projects, templates, and skills',
        responses: { 200: { description: 'Project hub catalog' } },
      },
      post: {
        operationId: 'createProject',
        tags: ['Workspace'],
        summary: 'Create a new project workspace (supports 6 workspaceLens modes, blank by default)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: COMMAND_CATALOG.find((c) => c.name === 'project_create')?.inputSchema || { type: 'object' },
            },
          },
        },
        responses: { 200: { description: 'Created project and updated catalog' } },
      },
    },
    '/api/media-providers': {
      get: {
        operationId: 'getMediaProviders',
        tags: ['Media Gateway'],
        summary: 'Read sanitized BYOK multimodal media provider settings (image/video/audio/comfyui)',
        responses: { 200: { description: 'Sanitized media provider config' } },
      },
      post: {
        operationId: 'saveMediaProviders',
        tags: ['Media Gateway'],
        summary: 'Save BYOK multimodal media provider configuration',
        responses: { 200: { description: 'Saved sanitized media provider config' } },
      },
    },
    '/api/approvals/{approvalId}/resolve': {
      post: {
        operationId: 'resolvePendingApproval',
        tags: ['Governance'],
        summary: 'Human-only approval or rejection of a Co-pilot pending action',
        parameters: [
          {
            name: 'approvalId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['approve'],
                properties: {
                  approve: { type: 'boolean' },
                  note: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Approval decision and execution result' } },
      },
    },
    '/api/events': {
      get: {
        operationId: 'subscribeWorkspaceEvents',
        tags: ['Realtime'],
        summary: 'Server-Sent Events (SSE) stream for live workspace sync and Agent presence updates',
        responses: { 200: { description: 'text/event-stream' } },
      },
    },
  };

  // Auto-generate one real typed OpenAPI path per command in COMMAND_CATALOG
  for (const cmd of COMMAND_CATALOG) {
    paths[`/api/commands/${cmd.name}`] = {
      post: {
        operationId: `cmd_${cmd.name}`,
        tags: [`Tools · ${cmd.stage}`],
        summary: cmd.description,
        'x-auteur-category': cmd.category,
        'x-auteur-mutates': cmd.mutates,
        'x-auteur-incurs-cost': cmd.incursCost,
        requestBody: {
          required: (cmd.inputSchema?.required || []).length > 0,
          content: {
            'application/json': {
              schema: cmd.inputSchema,
            },
          },
        },
        responses: {
          200: {
            description: 'Command execution receipt',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CommandResult' },
              },
            },
          },
        },
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Auteur 3.0 Universal AIGC Creation OS API',
      version: MCP_SERVER_INFO.version,
      description: `Local-first unified REST & standard MCP (${MCP_PROTOCOL_VERSION}) control plane with ${COMMAND_CATALOG.length} live atomic tools and backend-enforced Agent + Human Parity governance.`,
    },
    servers: [{ url: `http://127.0.0.1:${safePort}`, description: 'Local Auteur 3.0 Control Plane' }],
    paths,
    components: {
      schemas: {
        McpJsonRpcRequest: {
          type: 'object',
          required: ['jsonrpc', 'method'],
          properties: {
            jsonrpc: { type: 'string', const: '2.0' },
            id: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }] },
            method: { type: 'string' },
            params: { type: 'object', additionalProperties: true },
          },
        },
        McpJsonRpcResponse: {
          type: 'object',
          required: ['jsonrpc'],
          properties: {
            jsonrpc: { type: 'string', const: '2.0' },
            id: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }] },
            result: { type: 'object', additionalProperties: true },
            error: {
              type: 'object',
              properties: {
                code: { type: 'integer' },
                message: { type: 'string' },
              },
            },
          },
        },
        CommandResult: {
          type: 'object',
          required: ['ok'],
          properties: {
            ok: { type: 'boolean' },
            code: { type: 'string' },
            error: { type: 'string' },
            revision: { type: 'number' },
            actor: { type: 'string' },
            touchedNodeIds: { type: 'array', items: { type: 'string' } },
            pendingApproval: { type: 'boolean' },
            approvalId: { type: 'string' },
            summary: { type: 'string' },
          },
        },
      },
    },
  };
}
