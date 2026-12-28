export type Ownership = 'agent_draft' | 'user_edited' | 'external_import' | 'locked';
export type DirectorMode = 'auto' | 'copilot' | 'manual';
export type ThemePreference = 'system' | 'light' | 'dark';
export type AgentConnector = 'agy' | 'claude_code' | 'codex' | 'cursor' | 'openapi' | 'local';

export type NavSection =
  | 'home'
  | 'review'
  | 'matrix'
  | 'bible'
  | 'adapt'
  | 'assets'
  | 'media'
  | 'exports'
  | 'script'
  | 'canvas'
  | 'studio'
  | 'timeline'
  | 'connect'
  | 'skills';

export type CanvasNodeType =
  | 'text'
  | 'script'
  | 'director'
  | 'stage3d'
  | 'asset'
  | 'shot'
  | 'image'
  | 'video'
  | 'audio'
  | 'editor'
  | 'custom_task'
  | 'output'
  | 'group'
  | 'note';

export interface NodeTake {
  id: string;
  label: string;
  previewUrl: string;
  model: string;
  costUsd: number;
  createdAt: string;
}

export interface CanvasNodeData {
  prompt?: string;
  model?: string;
  mode?: string;
  aspectRatio?: string;
  durationSec?: number;
  voiceId?: string;
  audioTrackKind?: 'voiceover' | 'bgm' | 'sfx' | string;
  scenePreset?: string;
  cameraAngle?: string;
  previewUrl?: string;
  activeTakeIndex?: number;
  takeHistory?: NodeTake[];
  exportFormat?: string;
  bgmDucking?: number;
}

export interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  groupId?: string | null;
  color?: string;
  collapsed?: boolean;
  refId?: string | null;
  status?: 'idle' | 'running' | 'done' | 'waiting_external' | string;
  ownership?: Ownership;
  data?: CanvasNodeData;
  meta?: Record<string, string | number | boolean>;
}

export interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
  kind?: 'consistency' | 'sequence' | 'audio' | 'task' | string;
}

export interface ConsistencyLock {
  locked: boolean;
  characterIds: string[];
  sceneIds: string[];
  stylePrompt: string;
}

export interface AudioClip {
  id: string;
  track: 'dialogue' | 'sfx' | 'bgm';
  title: string;
  shotId?: string | null;
  startSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  voiceOrSource: string;
  text?: string;
  fileUrl?: string;
}

export interface PrevizActor {
  id: string;
  label: string;
  x: number;
  y: number;
  color: string;
}

export interface PrevizBlocking {
  camera: { x: number; y: number; angle: number; lens: string };
  actors: PrevizActor[];
}

export interface DailiesNote {
  id: string;
  author: string;
  role?: 'director' | 'producer' | 'qc' | string;
  timecode?: string;
  timecodeSec?: number;
  comment: string;
  drawingDataUrl?: string;
  source?: 'studio' | 'lan_review' | string;
  resolved: boolean;
  createdAt: string;
}

export type ShotProductionMode = 'live_plate' | 'hybrid_v2v' | 'pure_ai' | 'ai_pickup';

export type HybridVfxOp =
  | 'replace_bg'
  | 'set_extension'
  | 'relight'
  | 'weather_time'
  | 'cleanup'
  | 'add_extras'
  | 'alt_angle'
  | 'face_age'
  | 'live_bridge';

export interface PlateMetadata {
  reelName?: string;
  slateTake?: string;
  timecodeIn?: string;
  timecodeOut?: string;
  sourceInSec?: number;
  sourceOutSec?: number;
  fps?: number;
  handlesFrames?: number;
  trimmedPlateUrl?: string;
  cleanPlateUrl?: string;
  grayBallRefUrl?: string;
  cameraLens?: string;
  colorSpace?: string;
  logColorSpace?: string;
  lutName?: string;
  lightingNote?: string;
  lightingRefUrl?: string;
}

export interface HybridQcChecklist {
  lightingMatch?: boolean;
  skinFaceStable?: boolean;
  edgesClean?: boolean;
  grainLensMatch?: boolean;
}

export interface ShotCinemaSpecs {
  cameraId?: string;
  lensId?: string;
  apertureId?: string;
  lightingId?: string;
  dopMotionId?: string;
}

export interface ShotAuditIssue {
  code: string;
  severity: 'hard' | 'soft';
  message: string;
  dialogueId?: string;
}

export interface Shot {
  id: string;
  code: string;
  sceneId?: string;
  scene: string;
  title: string;
  durationSec: number;
  transition?: 'cut' | 'dissolve' | 'fade' | 'whip';
  framing: string;
  cameraMove: string;
  speaker: string;
  voiceKind?: 'on_screen' | 'off_screen' | 'voiceover' | 'inner' | 'silent';
  dialogue: string;
  dialogueIds?: string[];
  visualPrompt: string;
  videoPrompt: string;
  audioNote: string;
  model: string;
  castIds: string[];
  visualDisabledAssetIds?: string[];
  selectedOutfitByAssetId?: Record<string, string>;
  sourceExcerpt?: string;
  cinemaSpecs?: ShotCinemaSpecs;
  auditIssues?: ShotAuditIssue[];
  ownership: Ownership;
  previewUrl: string;
  mediaType: 'image' | 'video' | string;
  updatedAt: string;
  notes: string;
  qcStatus?: 'pass' | 'needs_fix' | 'pending' | string;
  lipSync?: boolean;
  endFrameUrl?: string;
  generateAudio?: boolean;
  dialogueAudioUrl?: string;
  lipSyncVideoUrl?: string;
  costUsd?: number;
  dirtyReason?: string;
  dirtyAt?: string;
  previz?: PrevizBlocking;
  dailiesNotes?: DailiesNote[];
  // Live-Action + AI Hybrid Production Fields
  productionMode?: ShotProductionMode;
  sourcePlateUrl?: string;
  sourcePlateType?: 'video' | 'image' | string;
  plateMeta?: PlateMetadata;
  vfxOp?: HybridVfxOp;
  vfxKeepPrompt?: string;
  hybridQc?: HybridQcChecklist;
  compLayers?: ShotCompLayers;
  cutFromEdit?: boolean;
  rerollCount?: number;
}

export interface ShotCompLayers {
  plateUrl?: string;
  cleanPlateUrl?: string;
  maskDataUrl?: string;
  aiCompUrl?: string;
  finalCompUrl?: string;
  activeOperation?: 'inpaint' | 'cleanup' | 'relight' | 'replace_bg' | 'set_extension';
  inpaintPrompt?: string;
  updatedAt?: string;
}

export type SceneProductionRoute =
  | 'pure_ai'
  | 'white_stage_hybrid'
  | 'green_screen_hybrid'
  | 'set_extension'
  | 'live_plate';

export interface Scene8ColorElements {
  cast: string[];
  props: string[];
  wardrobe: string[];
  setDressing: string[];
  vfx: string[];
  sound: string[];
  stunts: string[];
  notes: string[];
}

export interface SceneRouteRow {
  sceneId: string;
  episodeId: string;
  episodeCode: string;
  sceneCode: string;
  heading: string;
  location: string;
  intExt: string;
  timeOfDay: string;
  productionMode: SceneProductionRoute;
  scriptDirty: boolean;
  shotCount: number;
  lockedShotCount: number;
  dirtyShotCount: number;
  totalDurationSec: number;
  elements8: Scene8ColorElements;
}

export interface NleRoundtripDiffSummary {
  existingCount: number;
  incomingCount: number;
  addedCount: number;
  removedCount: number;
  durationChangedCount: number;
  reorderedCount: number;
  unchangedCount: number;
  lockedProtectedCount: number;
  estimatedSavedCostUsd: number;
}

export interface NleRoundtripDiff {
  summary: NleRoundtripDiffSummary;
  added: Array<{
    nextIndex: number;
    code: string;
    title: string;
    durationSec: number;
    productionMode: string;
    sourcePlateUrl?: string;
  }>;
  removed: Array<{
    shotId: string;
    code: string;
    title: string;
    locked: boolean;
    durationSec: number;
    estimatedSavedCostUsd: number;
  }>;
  durationChanged: Array<{
    shotId: string;
    code: string;
    title: string;
    locked: boolean;
    oldDurationSec: number;
    newDurationSec: number;
    deltaSec: number;
    deltaFrames: number;
    needsExtend: boolean;
  }>;
  reordered: Array<{
    shotId: string;
    code: string;
    title: string;
    oldIndex: number;
    nextIndex: number;
  }>;
  unchanged: Array<{
    shotId: string;
    code: string;
    title: string;
    locked: boolean;
  }>;
}

export interface SceneDialogueBaseline {
  id: string;
  speaker: string;
  speakerAssetId?: string | null;
  voiceKind: 'on_screen' | 'off_screen' | 'voiceover' | 'inner';
  text: string;
  emotion?: string;
  charOffset: number;
  estDurationSec?: number;
}

export interface SceneEntity {
  id: string;
  episodeId: string;
  sceneNumber: number;
  sceneCode: string;
  heading: string;
  location: string;
  intExt: '内' | '外' | '内外' | string;
  timeOfDay: string;
  body: string;
  lineStart: number;
  lineEnd: number;
  scriptHash: string;
  scriptDirty?: boolean;
  summary: string;
  locationAssetId?: string | null;
  cast: string[];
  castAssetIds: string[];
  props: string[];
  propAssetIds: string[];
  characterOutfitMap?: Record<string, string>;
  dialogues?: SceneDialogueBaseline[];
  vfx?: string;
  sound?: string;
  productionMode?: SceneProductionRoute;
  elements8?: Scene8ColorElements;
  shotStatus?: 'empty' | 'compiling' | 'ready' | 'needs_fix' | 'failed';
  lastError?: string;
}

export interface EpisodeStoryboardAudit {
  checkedAt: string;
  totalDialogues: number;
  coveredDialogues: number;
  dialogueCoverageRate: number;
  missingDialogues: Array<{
    sceneId: string;
    sceneCode: string;
    dialogueId: string;
    speaker: string;
    text: string;
  }>;
  hardIssueCount: number;
  softIssueCount: number;
  failedScenes: Array<{
    sceneId: string;
    sceneCode: string;
    error: string;
  }>;
  estimatedTotalSec: number;
  appliedSkills?: Array<{ name: string; title: string; kind: string; source: string }>;
}

export interface SceneBreakdown {
  id: string;
  sceneCode: string;
  heading: string;
  location?: string;
  intExt?: string;
  timeOfDay?: string;
  summary?: string;
  cast: string[];
  props: string[];
  vfx: string;
  sound: string;
}

export interface StripboardRow {
  location: string;
  sceneCount: number;
  episodeCount: number;
  episodes: string[];
  cast: string[];
  props: string[];
  reuseRatio: number;
  hasPaywallHook: boolean;
}

export interface AdaptationAnalysis {
  id: string;
  sourceTitle: string;
  sourceType: string;
  sourceRaw: string;
  createdAt: string;
  causalityChain: Array<{ beat: string; observation: string }>;
  directions: Array<{
    id: string;
    title: string;
    genre: string;
    keptStructure: string;
    worldPivot: string;
  }>;
}

export interface CharacterRelation {
  id: string;
  from: string;
  to: string;
  tension: string;
  arc: string;
}

export interface StoryBeat {
  id: string;
  episodeCode: string;
  stage: string;
  title: string;
  summary: string;
  hookType: string;
}

export interface DevelopmentBible {
  logline: string;
  targetAudience: string;
  distributionChannels: string[];
  episodePlanCount: number;
  targetRuntimeSec: number;
  worldBible: string;
  visualBible: string;
  colorPalette: string[];
  complianceNotes: string;
  relationships: CharacterRelation[];
  beats: StoryBeat[];
}

export interface AssetEpisodeState {
  episodeRange: string; // e.g. "EP01–EP10"
  outfit: string;
  condition: string;
}

export type AssetRoleTier =
  | 'lead'
  | 'supporting'
  | 'minor'
  | 'prop_key'
  | 'location_primary'
  | 'location_secondary';

export interface OutfitVariant {
  id: string;
  name: string;
  description: string;
  visualAnchor: string;
  isBaseline?: boolean;
  sceneCodes: string[];
  previewUrl?: string;
  ownership?: Ownership;
}

export interface AssetStateEvent {
  id: string;
  episodeIndex: number;
  sceneIndex: number;
  sceneCode: string;
  operation: 'set' | 'clear';
  scope: 'scene_only' | 'persistent';
  durability: 'momentary' | 'short_term' | 'permanent';
  category: 'costume_damage' | 'injury' | 'hair_makeup' | 'weather_wet' | 'prop_state' | 'lighting_mood';
  stateLabel: string;
  appearance: string;
  triggerQuote: string;
}

export interface AssetAppearanceRef {
  episodeId: string;
  episodeCode: string;
  sceneId?: string;
  sceneCode: string;
  outfitId?: string;
  activeStateIds?: string[];
}

export interface AssetMergeProposal {
  id: string;
  kind: 'merge_duplicate' | 'alias_collision' | 'drop_placeholder';
  assetKind: string;
  candidateIds: string[];
  candidateNames: string[];
  suggestedTargetId?: string;
  suggestedTargetName?: string;
  reason: string;
  confidence?: number;
}

export interface AssetCard {
  id: string;
  kind: 'character' | 'scene' | 'prop' | 'voice' | string;
  name: string;
  aliases?: string[];
  role: string;
  roleTier?: AssetRoleTier;
  summary: string;
  visualAnchor: string;
  genPrompt?: string;
  turnaroundSpec?: string;
  outfits?: string[];
  outfitVariants?: OutfitVariant[];
  stateTimeline?: AssetStateEvent[];
  appearances?: AssetAppearanceRef[];
  profile?: {
    gender?: string;
    ageStage?: string;
    occupation?: string;
    identityNote?: string;
    personalityNote?: string;
    spaceType?: 'interior' | 'exterior' | 'int_ext' | string;
    timeVariants?: string[];
    atmosphere?: string;
  };
  episodeStates?: AssetEpisodeState[];
  consistencySeed?: string;
  voiceProfile: string;
  voiceId?: string;
  voiceProvider?: string;
  ownership: Ownership;
  previewUrl: string;
  scope?: 'project' | 'shared';
  sharedId?: string;
  originProjectId?: string;
}

export interface ExportRecord {
  id: string;
  format: string;
  label: string;
  fileName: string;
  filePath: string;
  downloadUrl?: string;
  sizeBytes?: number;
  durationSec?: number;
  itemCount?: number;
  episodeCode?: string;
  note?: string;
  createdAt: string;
  exists?: boolean;
}

export interface SkillDoc {
  id: string;
  name: string;
  scope: string;
  enabled: boolean;
  description: string;
  content: string;
}

export interface MarketplaceSkill {
  id: string;
  name: string;
  category: string;
  scope: string;
  author: string;
  description: string;
  content: string;
}

export interface PluginAdapter {
  id: string;
  name: string;
  kind: string;
  method: string;
  endpoint: string;
  authHeader: string;
  enabled: boolean;
  description: string;
}

export interface ModelCapability {
  id: string;
  name: string;
  kind: 'video' | 'image' | 'audio' | string;
  tier: string;
  costPerUnit: number;
  unit: string;
  modes: string[];
  note: string;
  categories?: string[];
  isCustom?: boolean;
  channelId?: string;
  channelName?: string;
  isDefaultFor?: string[];
}

export interface ModelRegistryState {
  channels: Array<Record<string, any>>;
  models: Array<Record<string, any>>;
  defaults: Record<string, string>;
}

export interface Episode {
  id: string;
  code: string;
  title: string;
  arc?: string;
  productionTier?: 'hook_free' | 'paywall_gate' | 'batch_scale' | 'premium_cinema' | string;
  reviewStatus?: 'draft' | 'scripting' | 'rendering' | 'review' | 'approved' | string;
  estimatedCostUsd?: number;
  primaryLocation?: string;
  logline: string;
  scriptMd: string;
  subtitleStyle: 'cinema' | 'viral_vertical' | 'minimal';
  colorGrade?: string;
  consistencyLock?: ConsistencyLock;
  draftAnimaticUrl?: string | null;
  reviewAnnotations?: any[];
  reviewDiffs?: any[];
  scenes?: SceneEntity[];
  scriptContentHash?: string;
  scenesUpdatedAt?: string;
  storyboardAudit?: EpisodeStoryboardAudit | null;
  breakdown: SceneBreakdown[];
  shots: Shot[];
  canvasNodes: CanvasNode[];
  canvasEdges: CanvasEdge[];
  audioClips: AudioClip[];
}

export interface ProviderConfig {
  llmBaseUrl: string;
  llmModel: string;
  llmApiKey: string;
  defaultImageModel: string;
  defaultVideoModel: string;
  defaultTtsModel: string;
  comfyUiUrl: string;
  budgetCapUsd: number;
}

export type WorkbenchModuleId =
  | 'script'
  | 'assets'
  | 'studio'
  | 'canvas'
  | 'review'
  | 'media'
  | 'exports';

export interface WorkbenchConfig {
  enabledModules: WorkbenchModuleId[];
  defaultModule: WorkbenchModuleId;
  showEpisodeList: boolean;
  showSceneAnchors: boolean;
  compactSidebar?: boolean;
  presetId?: string;
}

export interface ProjectMeta {
  id: string;
  title: string;
  subtitle: string;
  aspectRatio: string;
  formatType?: string;
  workspaceLens?: string;
  workbenchConfig?: WorkbenchConfig;
  sandboxMode?: boolean;
  isDemoTemplate?: boolean;
  targetEpisodes?: number;
  tier?: string;
  genre: string;
  styleBible: string;
  mode: DirectorMode;
  activeAgentConnector?: AgentConnector | string;
  activeEpisodeId: string;
  workspaceDir: string;
  coverUrl?: string;
  showLutName?: string;
  showLutPath?: string;
  showLutTitle?: string;
  showLutSize?: number;
  updatedAt: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  subtitle: string;
  aspectRatio: string;
  formatType: string;
  workspaceLens?: string;
  tier: string;
  genre: string;
  episodeCount: number;
  shotCount: number;
  nodeCount?: number;
  updatedAt: string;
  coverUrl: string;
  workspaceDir: string;
  rootDir?: string;
  isLinked?: boolean;
}

export interface ProjectTemplate {
  id: string;
  category: string;
  name: string;
  badge: string;
  aspectRatio: string;
  formatType: string;
  tier: string;
  genre: string;
  tagline: string;
  palette: string[];
  styleBible: string;
  defaultLogline: string;
  targetAudience: string;
}

export interface JobItem {
  id: string;
  title: string;
  kind: string;
  origin: string;
  shotId: string | null;
  nodeId?: string | null;
  model: string;
  status: string;
  progress: number;
  costUsd: number;
  detail: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToolTrace {
  tool: string;
  summary: string;
  status: string;
  durationMs?: number;
  argsPreview?: string;
  approvalId?: string;
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  auditScore?: number;
  traces: ToolTrace[];
  createdAt: string;
}

export interface PendingApproval {
  id: string;
  tool: string;
  summary: string;
  actor: string;
  incursCost?: boolean;
  createdAt: string;
}

export interface WorkspaceState {
  project: ProjectMeta;
  bible: DevelopmentBible;
  adaptations?: AdaptationAnalysis[];
  episodes: Episode[];
  assets: AssetCard[];
  skills: SkillDoc[];
  plugins: PluginAdapter[];
  memoryMd: string;
  providers: ProviderConfig;
  jobs: JobItem[];
  messages: AgentMessage[];
  canUndo: boolean;
  canRedo?: boolean;
  revision?: number;
  pendingApprovals?: PendingApproval[];
}

export interface McpClientSetupConfig {
  title: string;
  httpConfig: string;
  stdioConfig: string;
  cliExample?: string;
}

export interface McpManifest {
  protocolVersion: string;
  endpoint?: string;
  openApiUrl?: string;
  serverInfo: { name: string; version: string; description?: string };
  tools: Array<{ name: string; stage?: string; description: string }>;
  clientConfigs?: Record<string, McpClientSetupConfig>;
}

export interface HubCatalog {
  activeProjectId: string;
  projects: ProjectSummary[];
  templates: ProjectTemplate[];
  marketplaceSkills: MarketplaceSkill[];
}

export interface GlobalAssetItem {
  uid: string;
  projectId: string;
  projectTitle: string;
  assetId: string;
  name: string;
  kind: string;
  role: string;
  visualAnchor: string;
  previewUrl: string;
  ownership: string;
}

export interface StorageStatusSummary {
  engine: string;
  dbPath: string;
  dbSizeBytes: number;
  journalMode: string;
  secretVaultBackend: string;
  projectCount: number;
  linkedProjectCount: number;
  globalAssetCount: number;
  historySnapshotCount: number;
  totalCostUsd: number;
  auditCount: number;
}

export interface LedgerSummary {
  totalCostUsd: number;
  callCount: number;
  byModel: Array<{ modelName: string; calls: number; costUsd: number }>;
  byProject: Array<{ projectId: string; calls: number; costUsd: number }>;
  recentAudit: Array<{
    id: number;
    actor: string;
    toolName: string;
    summary: string;
    status: string;
    createdAt: string;
  }>;
}
