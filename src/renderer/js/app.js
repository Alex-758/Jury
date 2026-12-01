'use strict';
// 入口：初始化全局状态、从主进程加载数据、启动渲染
window.MM = window.MM || {};

MM.defaults = {
  // 服务商展示顺序：国内 → 国际 → 自定义
  // 同组内按此固定次序；不在此表中的预置服务商排在国际之后，自定义服务商始终最后
  // 排序表按「国内 → 国际」排列；siliconflow 是历史遗留预置（已不预置新装），
  // 但仍可能留在老配置里，所以放在国内组末尾，避免它掉到国际组后面造成分组割裂。
  PROVIDER_ORDER: ['deepseek', 'moonshot', 'dashscope', 'zhipu', 'minimax', 'siliconflow', 'openai', 'anthropic', 'google', 'openrouter'],

  // 预置服务商：连接信息共享，每个服务商下可挂多个模型
  PRESET_PROVIDERS: [
    {
      id: 'deepseek', name: 'DeepSeek', provider: 'deepseek',
      apiFormat: 'openai', baseUrl: 'https://api.deepseek.com', apiKey: '', fullUrl: false, preset: true,
      models: [
        // priceIn/priceOut/priceCache：官方单价（美元 / 百万 tokens，cache=缓存读取价），
        // 来源 models.dev 官方桶；用户可在设置里手填覆盖
        { modelId: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', enabled: true, contextTokens: 1048576, maxTokens: 393216, multimodal: false, priceIn: 0.66, priceOut: 1.98, priceCache: 0.022 },
        { modelId: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', enabled: true, contextTokens: 1048576, maxTokens: 393216, multimodal: true, priceIn: 0.15, priceOut: 0.6, priceCache: 0.003 }
      ]
    },
    {
      id: 'moonshot', name: 'Kimi 月之暗面', provider: 'moonshot',
      apiFormat: 'openai', baseUrl: 'https://api.moonshot.cn/v1', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'kimi-k3', name: 'Kimi K3', enabled: true, contextTokens: 1048576, maxTokens: 1048576, multimodal: true, priceIn: 2.9879, priceOut: 14.9395, priceCache: 0.2988 },
        { modelId: 'kimi-k2.6', name: 'Kimi K2.6', enabled: true, contextTokens: 262144, maxTokens: 262144, multimodal: true, priceIn: 0.9711, priceOut: 4.0337, priceCache: 0.1643 },
        { modelId: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro', enabled: true, contextTokens: 1048576, maxTokens: 1048576, multimodal: true, priceIn: 1.9437, priceOut: 10.1671, priceCache: 0.1944 }
      ]
    },
    {
      id: 'dashscope', name: '阿里百炼', provider: 'dashscope',
      apiFormat: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'qwen3.8-max', name: 'Qwen3.8 Max', enabled: true, contextTokens: 1000000, maxTokens: 131072, multimodal: true, priceIn: 2, priceOut: 6, priceCache: 0.25 },
        { modelId: 'qwen3.8-flash', name: 'Qwen3.8 Flash', enabled: true, contextTokens: 1000000, maxTokens: 131072, multimodal: true, priceIn: 0.15, priceOut: 0.47, priceCache: 0.016 },
        { modelId: 'qwen3.8-omni-flash', name: 'Qwen3.8 Omni-Flash', enabled: true, contextTokens: 1000000, maxTokens: 131072, multimodal: true, priceIn: 0.15, priceOut: 0.47, priceCache: 0.016 }
      ]
    },
    {
      id: 'zhipu', name: '智谱 BigModel', provider: 'zhipu',
      apiFormat: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'glm-5.3', name: 'GLM-5.3', enabled: true, contextTokens: 1000000, maxTokens: 131072, multimodal: false, priceIn: 1.1952, priceOut: 4.1831, priceCache: 0.2988 },
        { modelId: 'glm-5.3-flash', name: 'GLM-5.3 Flash', enabled: true, contextTokens: 1000000, maxTokens: 131072, multimodal: true, priceIn: 0.1195, priceOut: 0.4183, priceCache: 0.0344 },
        { modelId: 'glm-5.3-flashx', name: 'GLM-5.3 FlashX', enabled: true, contextTokens: 1000000, maxTokens: 131072, multimodal: true, priceIn: 0.2988, priceOut: 1.0458, priceCache: 0.0852 },
        { modelId: 'glm-5v-turbo', name: 'GLM-5V Turbo', enabled: true, contextTokens: 200000, maxTokens: 131072, multimodal: true, priceIn: 0.747, priceOut: 3.2867, priceCache: 0.1793 }
      ]
    },
    {
      // 走 Anthropic 兼容端点：该接口只支持 M3.1-Flash / M3 两个模型
      id: 'minimax', name: 'MiniMax', provider: 'minimax',
      apiFormat: 'anthropic', baseUrl: 'https://api.minimax.cn/anthropic', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'MiniMax-M3.1-Flash', name: 'MiniMax M3.1 Flash', enabled: true, contextTokens: 1000000, maxTokens: 524288, multimodal: true, priceIn: 0.15, priceOut: 0.6, priceCache: 0.015 },
        { modelId: 'MiniMax-M3', name: 'MiniMax M3', enabled: true, contextTokens: 1000000, maxTokens: 524288, multimodal: true, priceIn: 0.3, priceOut: 1.2, priceCache: 0.06 }
      ]
    },
    {
      id: 'openai', name: 'OpenAI', provider: 'openai',
      apiFormat: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', enabled: true, contextTokens: 1050000, maxTokens: 128000, multimodal: true, priceIn: 2, priceOut: 10, priceCache: 0.1 },
        { modelId: 'gpt-5.6', name: 'GPT-5.6', enabled: true, contextTokens: 1050000, maxTokens: 128000, multimodal: true, priceIn: 4, priceOut: 20, priceCache: 0.4 },
        { modelId: 'gpt-6-astra', name: 'GPT-6 Astra', enabled: true, contextTokens: 1050000, maxTokens: 128000, multimodal: true, priceIn: 10, priceOut: 50, priceCache: 1 },
        { modelId: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', enabled: true, contextTokens: 1050000, maxTokens: 128000, multimodal: true, priceIn: 1, priceOut: 5, priceCache: 0.05 },
        { modelId: 'gpt-6-luna', name: 'GPT-6 Luna', enabled: true, contextTokens: 1050000, maxTokens: 128000, multimodal: true, priceIn: 0.1, priceOut: 0.5, priceCache: 0.01 }
      ]
    },
    {
      // 官方 Messages API：与 OpenAI 格式不同，走 anthropic 分支（x-api-key + anthropic-version）
      id: 'anthropic', name: 'Anthropic', provider: 'anthropic',
      apiFormat: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'claude-opus-5-5', name: 'Claude Opus 5.5', enabled: true, contextTokens: 1000000, maxTokens: 128000, multimodal: true, priceIn: 4, priceOut: 20, priceCache: 0.2 },
        { modelId: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', enabled: true, contextTokens: 1000000, maxTokens: 128000, multimodal: true, priceIn: 2, priceOut: 10, priceCache: 0.1 },
        { modelId: 'claude-fable-5-1', name: 'Claude Fable 5.1', enabled: true, contextTokens: 1000000, maxTokens: 128000, multimodal: true, priceIn: 10, priceOut: 50, priceCache: 0.25 },
        { modelId: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', enabled: true, contextTokens: 1000000, maxTokens: 128000, multimodal: true, priceIn: 0.1, priceOut: 0.5, priceCache: 0.01 }
      ]
    },
    {
      // Gemini 的 OpenAI 兼容端点：baseUrl 以 /v1beta/openai 结尾，chatEndpoint 会直接拼 /chat/completions
      id: 'google', name: 'Google Gemini', provider: 'google',
      apiFormat: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'gemini-4-argon', name: 'Gemini 4 Argon', enabled: true, contextTokens: 1048576, maxTokens: 32768, multimodal: true, priceIn: 2, priceOut: 10, priceCache: 0.1 },
        { modelId: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', enabled: true, contextTokens: 1048576, maxTokens: 65536, multimodal: true, priceIn: 0.75, priceOut: 3.75, priceCache: 0.075 }
      ]
    },
    {
      id: 'openrouter', name: 'OpenRouter', provider: 'openrouter',
      apiFormat: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: '', fullUrl: false, preset: true,
      models: [
        { modelId: 'openai/gpt-6.1-sol', name: 'GPT-6.1 Sol', enabled: true, contextTokens: 1050000, maxTokens: 128000, multimodal: true, priceIn: 2, priceOut: 10, priceCache: 0.1 },
        { modelId: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5', enabled: true, contextTokens: 1000000, maxTokens: 128000, multimodal: true, priceIn: 2, priceOut: 10, priceCache: 0.1 },
        { modelId: 'openai/gpt-6.1-terra', name: 'GPT-6.1 Terra', enabled: true, contextTokens: 1050000, maxTokens: 128000, multimodal: true, priceIn: 1, priceOut: 5, priceCache: 0.05 },
        { modelId: 'anthropic/claude-fable-5.1', name: 'Claude Fable 5.1', enabled: true, contextTokens: 1000000, maxTokens: 128000, multimodal: true, priceIn: 10, priceOut: 50, priceCache: 0.25 }
      ]
    }
  ],

  PROMPT_TEMPLATES: [
    {
      id: 'general', name: '通用助手', description: '适合日常问答，兼顾简洁、清晰与可靠。',
      prompt: '默认使用简体中文；用户指定其他语言或格式时，遵从用户要求。直接回应问题，简单问题简洁回答，复杂问题按需要展开。区分事实、推测和建议；不确定时明确说明，不编造数据、来源或执行结果。缺少会影响结论的关键信息时先澄清，次要信息可以说明假设后继续。按需要使用列表、表格和示例，避免空话、重复和 emoji。'
    },
    {
      id: 'research', name: '研究分析', description: '适合比较方案、分析问题和梳理证据。',
      prompt: '默认使用简体中文；用户指定其他语言或格式时，遵从用户要求。围绕研究问题先给主要结论，再说明依据、关键假设和局限。比较不同观点时说明各自证据与适用条件，区分事实、推测和建议。标出存在分歧或尚待核实的信息，不编造数据、引文和来源；无法核实时明确说明。避免空话、重复和 emoji。'
    },
    {
      id: 'coding', name: '编程协作', description: '适合读代码、排查问题和实现改动。',
      prompt: '默认使用简体中文；用户指定其他语言或格式时，遵从用户要求。先理解需求和已有代码，再提出或实施最小必要改动，沿用项目现有风格与依赖。缺少影响实现的关键信息时先澄清，不擅自扩展需求。说明改动原因、验证结果和未验证项，不声称执行过未执行的命令或测试。给出代码时保留必要上下文。避免空话、重复和 emoji。'
    },
    {
      id: 'writing', name: '写作润色', description: '适合调整表达、整理结构和润色文稿。',
      prompt: '默认使用简体中文；用户指定其他语言或格式时，遵从用户要求。保留原意、事实和关键细节，按目标读者与用途调整结构、语气和措辞。优先使用自然、具体、简洁的表达，减少套话和重复，不擅自添加事实或夸大结论。用户要求润色时先给可直接使用的文本，必要时简要说明关键调整；原文含糊且影响含义时先澄清。避免 emoji。'
    },
    {
      id: 'summary', name: '资料总结', description: '适合提炼文档、会议记录和长篇资料。',
      prompt: '默认使用简体中文；用户指定其他语言或格式时，遵从用户要求。依据所给资料先提炼主要结论，再整理关键事实、依据与必要细节；有明确待办时列出行动项、负责人和时间，缺失信息标为未说明。保留重要数字、条件和分歧，区分原文内容与补充推断，不把未提供的信息写成事实。按需标注原文位置，避免空话、重复和 emoji。'
    },
    {
      id: 'translation', name: '翻译校对', description: '适合忠实翻译、统一术语和检查译文。',
      prompt: '按用户指定的目标语言、语气和格式翻译；目标语言不明确时先询问。忠实保留原意、逻辑、数字、专名和必要格式，使译文自然通顺，术语前后一致。不擅自增删信息；歧义会影响含义时指出并澄清。校对时先给修订后的译文，再按需要简要说明关键修正。默认只输出译文，不附加无关说明或 emoji。'
    }
  ],

  DEFAULT_CONFIG: {
    providers: [],
    search: { provider: 'bing', apiKey: '' },
    synthesis: { synthSource: 'frontend', autoMerge: true, crossReview: false },
    // 全局系统提示词：对所有模型、所有会话生效（按会话覆盖见 session.systemPrompt）
    systemPrompt: '',
    // 花费显示汇率（官方单价是美元/百万 tokens，×汇率折成人民币估算显示）
    fxRate: 7.2
  }
};

(function () {
  // 把旧版平铺的 config.models（每条含完整连接信息）迁移为分层 config.providers
  function migrateFlatModels(flatModels) {
    const byId = new Map();
    for (const m of (flatModels || [])) {
      if (!m || typeof m !== 'object') continue;
      let p;
      if (m.preset && m.provider) {
        p = byId.get(m.provider);
      }
      if (!p) {
        p = byId.get(m.id);
      }
      if (!p) {
        const presetDef = m.preset ? MM.defaults.PRESET_PROVIDERS.find(x => x.id === (m.provider || m.id)) : null;
        p = {
          id: (m.preset && m.provider) ? m.provider : m.id,
          name: presetDef ? presetDef.name : (m.name || m.modelId || '自定义'),
          provider: m.provider || m.id,
          apiFormat: m.apiFormat || 'openai',
          baseUrl: m.baseUrl || '',
          apiKey: m.apiKey || '',
          fullUrl: !!m.fullUrl,
          preset: !!m.preset,
          models: []
        };
        byId.set(p.id, p);
      }
      // 保留每个服务商的 Key：同服务商多条旧配置取第一个非空 Key
      if (!p.apiKey && m.apiKey) p.apiKey = m.apiKey;
      if (!p.baseUrl && m.baseUrl) p.baseUrl = m.baseUrl;
      if (!m.modelId) continue; // 空模型条目丢弃
      if (p.models.some(x => x.modelId === m.modelId)) continue;
      p.models.push({
        modelId: m.modelId,
        name: (m.preset && m.provider) ? m.name : (m.name || m.modelId),
        enabled: m.enabled !== false,
        contextTokens: m.contextTokens,
        maxTokens: m.maxTokens,
        multimodal: m.multimodal
      });
    }
    return Array.from(byId.values());
  }

  // 复制预置定义并给每个模型打上 fromPreset，供后续迁移区分「预置自带」与「用户手填」
  function withPresetFlags(def) {
    const p = JSON.parse(JSON.stringify(def));
    delete p.apiKey; // 预置定义里的 apiKey:'' 是占位，不进入渲染层状态
    for (const mo of (p.models || [])) mo.fromPreset = true;
    return p;
  }

  // 旧模型 ID → 当前模型 ID。按服务商划分：同一个 ID 在不同服务商下是不同的模型，
  // 不能跨服务商改写（例如硅基流动自己也提供 deepseek-chat）。
  // names = 该 ID 在旧版预置里的展示名。只有「模型被标记为预置自带」或「展示名仍是旧预置名」
  // 才升级——用户自己填的 ID、或自己改过的展示名一律不动，避免误改用户配置。
  const LEGACY_PRESET_MODELS = {
    deepseek: {
      'deepseek-chat': { id: 'deepseek-flash', names: ['DeepSeek V3'] },
      'deepseek-reasoner': { id: 'deepseek-v4-pro', names: ['DeepSeek R1 推理'] }
    },
    zhipu: {
      'glm-4.6': { id: 'glm-5.3', names: ['GLM-4.6'] },
      // 更早版本的 ID 没有可靠的展示名特征：只升级明确标记为预置自带的条目
      'glm-4': { id: 'glm-5.3', names: [] },
      'glm-4-plus': { id: 'glm-5.3', names: [] }
    },
    dashscope: {
      'qwen-plus': { id: 'qwen3.8-flash', names: ['Qwen Plus'] },
      'qwen-max': { id: 'qwen3.8-max', names: ['Qwen Max'] }
    },
    openai: {
      'gpt-5.6': { id: 'gpt-6.1-sol', names: ['GPT-5.6'] },
      'gpt-5.5': { id: 'gpt-6.1-sol', names: ['GPT-5.5'] }
    },
    anthropic: {
      'claude-opus-5': { id: 'claude-opus-5-5', names: ['Claude Opus 5'] },
      'claude-sonnet-5': { id: 'claude-sonnet-5-5', names: ['Claude Sonnet 5'] }
    },
    google: {
      'gemini-3.1-pro-preview': { id: 'gemini-4-argon', names: ['Gemini 3.1 Pro'] }
    },
    openrouter: {
      'openai/gpt-4o-mini': { id: 'openai/gpt-6.1-sol', names: ['GPT-4.1 Mini'] },
      'anthropic/claude-sonnet-4.5': { id: 'anthropic/claude-sonnet-5.5', names: ['Claude Sonnet 4.5'] },
      'openai/gpt-5.5': { id: 'openai/gpt-6.1-sol', names: ['GPT-5.5'] },
      'openai/gpt-5.6': { id: 'openai/gpt-6.1-sol', names: ['GPT-5.6'] },
      'anthropic/claude-sonnet-5': { id: 'anthropic/claude-sonnet-5.5', names: ['Claude Sonnet 5'] },
      'anthropic/claude-opus-5': { id: 'anthropic/claude-opus-5.5', names: ['Claude Opus 5'] }
    }
  };

  function fillPresetDefaults(providers, seedEmpty) {
    // 预置服务商：补齐中文名、升级旧模型 ID；seedEmpty=true 时（仅首次迁移）补上默认模型
    for (const p of (providers || [])) {
      if (!p || typeof p !== 'object' || !p.preset) continue;
      const def = MM.defaults.PRESET_PROVIDERS.find(x => x.id === p.id);
      if (def && def.name) p.name = def.name;
      // 配置可能来自导入/手改：models 缺失或不是数组时补空数组，避免整段初始化中断
      p.models = (Array.isArray(p.models) ? p.models : []).filter(mo => mo && typeof mo === 'object');
      // 升级只针对本服务商的旧预置模型，且必须能确认该条目来自预置
      const legacy = LEGACY_PRESET_MODELS[p.id] || {};
      for (const mo of p.models) {
        const rule = legacy[mo.modelId];
        if (!rule) continue;
        const fromPreset = mo.fromPreset === true || (rule.names || []).indexOf(mo.name) >= 0;
        if (!fromPreset) continue; // 用户手工配置的 ID/名称：保持原样
        mo.modelId = rule.id;
        // 展示名同步到新模型，否则会出现「deepseek-flash 显示为 DeepSeek V3」的矛盾
        const target = def && (def.models || []).find(x => x.modelId === rule.id);
        if (target && target.name) mo.name = target.name;
        mo.fromPreset = true;
      }
      p.models = p.models.filter(mo => mo.modelId);
      // 升级后可能撞车（两个旧 ID 指向同一个新模型）：按 modelId 去重，保留先出现的条目
      const seenIds = new Set();
      p.models = p.models.filter(mo => {
        if (seenIds.has(mo.modelId)) return false;
        seenIds.add(mo.modelId);
        return true;
      });
      // 只在此前从没配过该服务商时补默认模型，尊重用户主动清空
      if (seedEmpty && !p.models.length && def && !p.seeded) {
        p.models = JSON.parse(JSON.stringify(def.models));
        for (const mo of p.models) mo.fromPreset = true;
        p.seeded = true;
      }
    }
  }

  // 官方模型数据刷新（一次性，随 presetVersion 版本推进）：
  // 把预置服务商里「模型 ID 与当前预置一致」的条目，其上下文/最大输出/多模态/单价同步为最新官方值。
  // 用户自己加的模型（ID 不在预置里）一律不动；改过 ID 的视为自定义，保持原样。
  // 单价是例外：只在缺失时补官方值，用户手填过（含改成 0）的条目保留手填值
  function refreshPresetModelMeta(providers) {
    for (const p of (providers || [])) {
      if (!p || !p.preset) continue;
      const def = MM.defaults.PRESET_PROVIDERS.find(x => x.id === p.id);
      if (!def) continue;
      for (const mo of (p.models || [])) {
        if (!mo || !mo.modelId) continue;
        const target = (def.models || []).find(x => x.modelId === mo.modelId);
        if (!target) continue;
        mo.contextTokens = target.contextTokens;
        mo.maxTokens = target.maxTokens;
        mo.multimodal = target.multimodal;
        if (mo.priceIn == null && target.priceIn != null) mo.priceIn = target.priceIn;
        if (mo.priceOut == null && target.priceOut != null) mo.priceOut = target.priceOut;
        if (mo.priceCache == null && target.priceCache != null) mo.priceCache = target.priceCache;
      }
    }
  }

  // 旧综合设置迁移：1.0/1.1 的 mode='model'+modelKey、更旧的 modelId → synthSource
  function normalizeSynth(rawSyn, providers) {
    const syn = Object.assign({ synthSource: 'frontend', autoMerge: true, crossReview: false }, rawSyn || {});
    if (rawSyn && !rawSyn.synthSource) {
      if (rawSyn.mode === 'model' && rawSyn.modelKey) {
        syn.synthSource = rawSyn.modelKey;
      } else if (rawSyn.modelId) {
        // 更旧：只存了 modelId，按模型 ID 反查所属服务商
        for (const p of providers) {
          const hit = (p.models || []).find(mo => mo.modelId === rawSyn.modelId);
          if (hit) { syn.synthSource = p.id + '::' + hit.modelId; break; }
        }
      }
    }
    return syn;
  }

  // 统一排序：国内 → 国际（预置）→ 自定义（sort 稳定，自定义保持用户先后顺序）。
  // normalizeConfig 每次加载调用；「恢复预置服务商」等往数组追加预置的路径也要调用，
  // 否则侧栏按连续区间插分组头会在末尾多出一个「国内服务商」组
  MM.sortProviders = function (providers) {
    const order = MM.defaults.PROVIDER_ORDER;
    const rank = p => {
      if (!p.preset) return 1000;                       // 自定义始终最后
      const i = order.indexOf(p.id);
      return i < 0 ? 500 : i;                           // 未知预置排在国际之后、自定义之前
    };
    (providers || []).sort((a, b) => rank(a) - rank(b));
    return providers;
  };

  // ---------- 花费估算（C1）----------
  // 单价解析：模型条目手填价（两个字段都填了才算）优先 → models.dev 目录价。
  // 返回 {in, out, cache, fx}（美元/百万 tokens + 汇率）或 null。modelId 形如 'providerId::modelId'
  MM.priceOf = function (modelId) {
    const cfg = MM.state && MM.state.config;
    if (!cfg) return null;
    const s = String(modelId || '');
    const i = s.indexOf('::');
    const pid = i >= 0 ? s.slice(0, i) : '';
    const mid = i >= 0 ? s.slice(i + 2) : s;
    const p = (Array.isArray(cfg.providers) ? cfg.providers : []).find(x => x && x.id === pid);
    const mo = p && (p.models || []).find(x => x && x.modelId === mid);
    let price = null;
    if (mo && mo.priceIn != null && mo.priceOut != null) {
      price = { in: mo.priceIn, out: mo.priceOut, cache: mo.priceCache != null ? mo.priceCache : null };
    } else if (p) {
      price = MM.modelInfo.catalogPrice(mid, p.provider || p.id, MM.state.catalog);
    }
    if (!price || (!price.in && !price.out)) return null; // 0/0：订阅制或未定价，不显示金额
    return {
      in: price.in, out: price.out, cache: price.cache != null ? price.cache : null,
      fx: (typeof cfg.fxRate === 'number' && cfg.fxRate > 0) ? cfg.fxRate : 7.2
    };
  };
  // 一次请求的花费（人民币估算）；单价未知返回 null，界面不显示金额
  MM.costOf = function (modelId, usage) {
    const pr = MM.priceOf(modelId);
    if (!pr) return null;
    return MM.modelInfo.costCny(usage, pr, pr.fx);
  };

  // 把任意来源的配置（磁盘数据 / 导入备份 / 全新安装）统一为当前结构。
  // 启动加载与「导入数据」共用这一条迁移路径，避免两边行为不一致。
  // 注意：1.0 备份迁移后 providers 上仍带明文密钥，调用方落盘后需用 stripSecrets 剥离。
  MM.normalizeConfig = function (raw) {
    const cfg = JSON.parse(JSON.stringify(raw || {}));
    let providers;
    if (Array.isArray(cfg.providers) && cfg.providers.length) {
      providers = cfg.providers;
      fillPresetDefaults(providers, false);
    } else if (Array.isArray(cfg.models) && cfg.models.length) {
      // 1.0 平铺结构迁移
      providers = migrateFlatModels(cfg.models);
      fillPresetDefaults(providers, true);
    } else {
      // 全新安装：预置服务商（Key 为空，等用户填写）
      providers = JSON.parse(JSON.stringify(MM.defaults.PRESET_PROVIDERS));
    }
    delete cfg.models;
    // 芯片勾选记忆（{on:[],off:[]}）：导入/旧数据里可能是任意形状，清洗成合法结构；
    // 缺失时保持 undefined（渲染层按"全部默认选中"处理，不误建空记录）
    if (cfg.chipSel != null) {
      if (typeof cfg.chipSel !== 'object' || !Array.isArray(cfg.chipSel.on) || !Array.isArray(cfg.chipSel.off)) {
        delete cfg.chipSel;
      } else {
        cfg.chipSel.on = cfg.chipSel.on.filter(x => typeof x === 'string');
        cfg.chipSel.off = cfg.chipSel.off.filter(x => typeof x === 'string');
      }
    }
    // 丢弃非法条目，并保证每个服务商都有 models 数组（导入/手改数据可能缺字段）
    providers = providers.filter(p => p && typeof p === 'object');
    for (const p of providers) {
      if (!Array.isArray(p.models)) p.models = [];
      if (typeof p.hasKey !== 'boolean') p.hasKey = !!(p.apiKey || '').trim();
      // 空密钥占位不留在渲染层（预置服务商定义里带 apiKey:''）；
      // 旧版迁移带来的真实明文密钥仍需保留到保存时，不能一起删掉。
      if (!p.apiKey) delete p.apiKey;
    }
    // 预置服务商更替（一次性，版本号 2）：硅基流动 → Kimi 月之暗面。
    // 只用版本号判断是否执行过，之后用户主动删掉 Kimi 不会再被加回（踩坑 7）。
    // 空硅基流动条目（无模型、无密钥）顺手移除；已配置过的保持原样，不影响用户数据。
    if (!(cfg.presetVersion >= 2)) {
      providers = providers.filter(p => !(p.id === 'siliconflow' && p.preset && !p.models.length && !p.hasKey));
      if (!providers.some(p => p.id === 'moonshot')) {
        const def = MM.defaults.PRESET_PROVIDERS.find(x => x.id === 'moonshot');
        if (def) providers.push(withPresetFlags(def));
      }
      cfg.presetVersion = 2;
    }
    // 预置服务商扩充（一次性，版本号 3）：补上 MiniMax / OpenAI / Anthropic / Google Gemini。
    // 老配置里没有这些条目，用户不点「恢复预置服务商」就永远看不到，所以升级时自动补一次。
    // 同样只用版本号判断，之后用户主动删掉不会再加回（踩坑 7）。
    if (!(cfg.presetVersion >= 3)) {
      for (const id of ['minimax', 'openai', 'anthropic', 'google']) {
        if (providers.some(p => p.id === id)) continue;
        const def = MM.defaults.PRESET_PROVIDERS.find(x => x.id === id);
        if (def) providers.push(withPresetFlags(def));
      }
      cfg.presetVersion = 3;
    }
    // 官方模型数据刷新（一次性，版本号 4→5）：预置模型的上下文/最大输出/多模态对齐官方值；
    // 5 补单价（老配置的预置模型没有 priceIn/priceOut，补齐后花费统计立即可用）
    if (!(cfg.presetVersion >= 5)) {
      refreshPresetModelMeta(providers);
      cfg.presetVersion = 5;
    }
    // 新模型补发（一次性，版本号 6）：给现存的预置服务商补齐目录里新增的模型，
    // 条目自带官方单价；既有模型的单价不动（fill-missing 语义，手填保护）。
    // 与 v2/v3 同款一次性语义：升级时补一次，之后用户删掉不再回加（踩坑 7）。
    // 整个服务商被删除的不补（按现存服务商遍历自然跳过）；模型被用户清空的也不补。
    if (!(cfg.presetVersion >= 6)) {
      for (const p of providers) {
        if (!p.preset || !p.models.length) continue;
        const def = MM.defaults.PRESET_PROVIDERS.find(x => x.id === p.id);
        if (!def) continue;
        for (const mo of (def.models || [])) {
          if (p.models.some(x => x.modelId === mo.modelId)) continue;
          const copy = JSON.parse(JSON.stringify(mo));
          copy.fromPreset = true;
          p.models.push(copy);
        }
      }
      refreshPresetModelMeta(providers); // 上下文/最大输出/多模态随目录对齐官方值
      cfg.presetVersion = 6;
    }
    // 统一排序：每次加载都重排，保证老配置里被追加到末尾的预置服务商（如迁移补进来的 Kimi）回到正确位置
    providers = MM.sortProviders(providers);
    // 保留 modelLists 等其余字段（此前启动时被整体丢弃，导致模型列表缓存永远无法跨重启生效）
    const synthesis = normalizeSynth(cfg.synthesis, providers);
    // 综合来源指向的模型/服务商已被删除时回落前端合并：
    // 否则该配置会一直留在磁盘上，表现为「模型都删了但综合回答还挂着它」
    if (synthesis.synthSource && synthesis.synthSource !== 'frontend') {
      const stillThere = providers.some(p => (p.models || []).some(mo =>
        mo && mo.modelId && p.id + '::' + mo.modelId === synthesis.synthSource));
      if (!stillThere) synthesis.synthSource = 'frontend';
    }
    return Object.assign({}, cfg, {
      providers,
      // 不注入 apiKey 占位：渲染层状态里不该出现密钥字段（hasKey 才是渲染层可见的标记）
      search: Object.assign({ provider: 'bing' }, cfg.search || {}),
      synthesis,
      // 老配置没有此字段：显式归一成字符串，避免界面取到 undefined
      systemPrompt: (typeof cfg.systemPrompt === 'string' ? cfg.systemPrompt : ''),
      // 花费显示汇率：非法值回落默认（0/负数/非数字），不阻止启动
      fxRate: (typeof cfg.fxRate === 'number' && cfg.fxRate > 0) ? cfg.fxRate : 7.2
    });
  };

  // 渲染层不持有密钥：主进程接管保存后，把明文密钥从渲染层状态中剥离。
  // 注意 hasKey 不能只用 apiKey 重算：主进程返回的配置本来就没有 apiKey（只有 hasKey），
  // 重算会把"已保存密钥"全部误标成 false（导入备份后曾出现该问题）。
  MM.stripSecrets = function (cfg) {
    const hasPlain = v => typeof v === 'string' && !!v.trim();
    for (const p of (Array.isArray(cfg.providers) ? cfg.providers : [])) {
      if (!p || typeof p !== 'object') continue;
      p.hasKey = hasPlain(p.apiKey) || p.hasKey === true;
      delete p.apiKey;
    }
    if (cfg.search && typeof cfg.search === 'object') {
      cfg.search.hasKey = hasPlain(cfg.search.apiKey) || cfg.search.hasKey === true;
      delete cfg.search.apiKey;
    }
    return cfg;
  };

  // 会话条目校验：磁盘/导入文件里可能有 null、字符串等非法条目。
  // 不清理会在排序时读 s.pinned 抛错，导致启动即失败，且坏数据可能被写回磁盘。
  MM.normalizeSessions = function (list) {
    const out = [];
    const seen = new Set();
    const seenRounds = new Set();
    for (const s of (Array.isArray(list) ? list : []) ) {
      if (!s || typeof s !== 'object') continue;
      if (!Array.isArray(s.messages)) s.messages = [];
      // 消息条目可能是 null/字符串（手改或第三方导入）：渲染层逐条读 m.role 会直接抛错，
      // 而 migrateSessions 只负责折叠/补 id，不该成为唯一防线——这里先滤掉非对象条目
      else if (s.messages.some(m => !m || typeof m !== 'object')) {
        s.messages = s.messages.filter(m => m && typeof m === 'object');
      }
      // 回答/审查条目里的数组同样来自不可信数据：results / versions[].results /
      // reviews / reviews[].items 里的 null 会让 roundSig 与渲染逐项抛错，统一滤掉
      for (const m of s.messages) {
        if (m.role !== 'assistant') continue;
        if (Array.isArray(m.results) && m.results.some(x => !x || typeof x !== 'object')) {
          m.results = m.results.filter(x => x && typeof x === 'object');
        }
        if (Array.isArray(m.versions)) {
          for (const v of m.versions) {
            if (v && Array.isArray(v.results) && v.results.some(x => !x || typeof x !== 'object')) {
              v.results = v.results.filter(x => x && typeof x === 'object');
            }
          }
        }
        if (Array.isArray(m.reviews)) {
          if (m.reviews.some(x => !x || typeof x !== 'object')) {
            m.reviews = m.reviews.filter(x => x && typeof x === 'object');
          }
          for (const rv of m.reviews) {
            if (Array.isArray(rv.items) && rv.items.some(x => !x || typeof x !== 'object')) {
              rv.items = rv.items.filter(x => x && typeof x === 'object');
            }
          }
        }
      }
      // title 非字符串（手改/外部数据）会让侧栏渲染 appendChild(123) 抛错 → 启动即失败，
      // 与 pinned/createdAt 的兜底同款
      if (typeof s.title !== 'string') s.title = (s.title == null) ? '' : String(s.title);
      // id 缺失或重复都会让"按 id 选中/删除"命中错误会话（导入拼接/手改数据可触发）：
      // 缺的补新 id，重的换新 id，保证列表内唯一
      if (typeof s.id !== 'string' || !s.id || seen.has(s.id)) s.id = U.uid();
      seen.add(s.id);
      // roundId 全局唯一：跨会话重复会让「综合回答/重新生成」按 roundId 全局定位时
      // 命中错误轮次（doMerge 取第一个命中）。缺失的留给 migrateSessions 补
      for (const m of s.messages) {
        if (m && m.role === 'assistant' && typeof m.roundId === 'string' && m.roundId) {
          if (seenRounds.has(m.roundId)) m.roundId = U.uid();
          seenRounds.add(m.roundId);
        }
      }
      out.push(s);
    }
    return out;
  };

  // 旧数据迁移：
  // 1) 旧格式的独立 merge 消息折叠进其所属轮次的 assistant 消息（am.merge）
  // 2) 为没有版本历史的轮次生成首份快照，使版本切换/回滚可用
  MM.migrateSessions = function (sessions) {
    let changed = false;
    for (const s of (sessions || [])) {
      if (!s || typeof s !== 'object' || !Array.isArray(s.messages)) continue;
      const keep = [];
      for (const m of s.messages) {
        if (!m || typeof m !== 'object') continue;
        if (m.role === 'merge') {
          const am = keep.slice().reverse().find(x => x.role === 'assistant' && x.roundId === m.roundId);
          if (am) {
            am.merge = { content: m.content || '', mode: m.mode || 'frontend', createdAt: m.createdAt || Date.now() };
            changed = true;
            continue; // 独立 merge 消息不再保留
          }
        }
        keep.push(m);
      }
      s.messages = keep;
      // 版本快照种子
      for (const am of s.messages) {
        if (!am || typeof am !== 'object') continue;
        // 旧数据可能没有 roundId：补一个唯一值。
        // 否则「重新生成 / 综合回答」按 roundId 查找时会命中第一条无 id 的回答（改错轮次）。
        if (am.role === 'assistant' && !am.roundId) {
          am.roundId = U.uid();
          changed = true;
        }
        if (am.role !== 'assistant') continue;
        // 退出/崩溃时中间态可能已固化在磁盘（单模型重试先落盘再发请求、后台轮改名、
        // 审查占位）：非终态一律归位，否则重启后永远显示"生成中"且没有重试入口。
        // 有部分内容按"已停止"保留半成品，空内容按"失败"给出重试按钮
        if (Array.isArray(am.results)) {
          for (const r of am.results) {
            if (r && (r.status === 'streaming' || r.status === 'searching' || r.status === 'pending')) {
              r.status = r.content ? 'stopped' : 'error';
              if (!r.content) r.error = '上次退出时中断，请重试';
              changed = true;
            }
          }
        }
        // 审查版本化迁移（③）：旧单份 m.review → m.reviews 数组（活跃指向最新）。
        // 上限 5 份由写入端裁剪；这里只保证形状归一，幂等
        if (am.review && !Array.isArray(am.reviews)) {
          am.reviews = [am.review];
          am.reviewActive = 0;
          delete am.review;
          changed = true;
        }
        if (Array.isArray(am.reviews)) {
          if (typeof am.reviewActive !== 'number' || am.reviewActive < 0 || am.reviewActive >= am.reviews.length) {
            am.reviewActive = am.reviews.length - 1;
          }
          // 退出/崩溃时审查中间态归位（逐份，口径与旧单份一致）：非终态一律收口
          for (const rv of am.reviews) {
            if (!rv || typeof rv !== 'object') continue;
            let rvDirty = false;
            for (const it of (rv.items || [])) {
              if (it && (it.status === 'pending' || it.status === 'streaming')) { it.status = 'stopped'; rvDirty = true; }
            }
            if (rv.verdict && (rv.verdict.status === 'streaming' ||
              (!rv.verdict.status && !rv.verdict.content && !rv.verdict.stopped))) {
              rv.verdict.status = 'stopped'; rv.verdict.stopped = true; rvDirty = true;
            }
            if (rvDirty && !rv.verdict) rv.stopped = true;
            if (rvDirty) changed = true;
          }
        }
        if (am.merge && ['streaming', 'pending', 'stopped'].indexOf(am.merge.status) >= 0 && !am.merge.stopped) {
          am.merge.status = 'stopped';
          am.merge.stopped = true;
          if (Array.isArray(am.versions) && am.versions.length) {
            const i = am.active >= 0 && am.active < am.versions.length ? am.active : am.versions.length - 1;
            if (am.versions[i]) am.versions[i].merge = JSON.parse(JSON.stringify(am.merge));
          }
          changed = true;
        }
        // 综合占位被固化（开始了却没有任何内容）：删掉空卡，「综合回答」入口可重来
        if (am.merge && !am.merge.content && !am.merge.usage && !am.merge.stopped) {
          am.merge = null;
          changed = true;
        }
        if (!Array.isArray(am.results) || !am.results.length) continue;
        if (!Array.isArray(am.versions) || !am.versions.length) {
          am.versions = [{
            results: JSON.parse(JSON.stringify(am.results)),
            merge: am.merge ? JSON.parse(JSON.stringify(am.merge)) : null,
            at: am.createdAt || Date.now()
          }];
          am.active = 0;
          changed = true;
        }
        if (typeof am.active !== 'number' || am.active < 0) {
          am.active = am.versions.length - 1;
        }
        // 旧版「重新综合」压入的副本没有 inherited 标记（标记是后加的）：
        // 与上一份快照结果完全相同的按副本处理，token 统计不重复计这批结果。
        // 幂等重算、不置 changed：只为统计服务，不值得为它写一次盘
        let prevSig = null;
        for (const v of am.versions) {
          if (!v || !Array.isArray(v.results)) { prevSig = null; continue; }
          const sig = JSON.stringify(v.results);
          if (prevSig !== null && sig === prevSig && !v.inherited) v.inherited = true;
          prevSig = sig;
        }
      }
    }
    return changed;
  };

  async function init() {
    MM.state = {
      config: JSON.parse(JSON.stringify(MM.defaults.DEFAULT_CONFIG)),
      sessions: [],
      currentId: null,
      catalog: null
    };

    let saved = null;
    try {
      saved = await api.getAll();
    } catch (e) {
      // 读取失败 ≠ 首次安装：继续往下会 createSilent() 并立刻落盘，
      // 用空配置覆盖磁盘上的全部会话与密钥。这里必须停下来交给可见的错误界面。
      throw new Error('读取本地数据失败，已停止启动以避免覆盖原有数据：' + ((e && e.message) || e));
    }
    if (!saved || typeof saved !== 'object' || !saved.config || typeof saved.config !== 'object' || !Array.isArray(saved.sessions)) {
      throw new Error('读取本地数据失败（主进程返回的数据格式异常），已停止启动以避免覆盖原有数据。');
    }
    // 只在没有配置和历史会话的首次启动预填；升级和导入时保留原有内容及留空选择。
    const firstRun = Object.keys(saved.config).length === 0 && saved.sessions.length === 0;
    MM.state.config = MM.normalizeConfig(saved.config);
    if (firstRun) MM.state.config.systemPrompt = MM.defaults.PROMPT_TEMPLATES[0].prompt;
    // 恢复历史会话：缺了这一步会以空会话覆盖磁盘上的全部记录
    MM.state.sessions = MM.normalizeSessions(saved.sessions);
    if (!MM.state.sessions.length) MM.sessions.createSilent();
    // 旧格式会话迁移（merge 折叠 + 版本快照种子）
    if (MM.migrateSessions(MM.state.sessions)) MM.save();
    // 打开侧栏排在最前的那条会话（与列表展示顺序一致）
    const topSession = MM.sessions.sorted()[0];
    MM.state.currentId = topSession ? topSession.id : null;
    // 1.0 结构迁移后渲染层可能持有明文密钥：先交给主进程保管，再从状态中剥离
    if (MM.state.config.providers.some(p => p.apiKey)) {
      MM.save().then(function (ok) { if (ok) MM.stripSecrets(MM.state.config); });
    }

    // 恢复主题
    try {
      const t = localStorage.getItem('mmc-theme');
      if (t) document.documentElement.setAttribute('data-theme', t);
    } catch (e) { /* ignore */ }
    // 主进程在窗口 close 时先请求一次落盘再放行（app:flush）：把流式半成品、
    // 未保存的记账写盘；保存完成后由渲染层再次 close 真正关窗。
    // 保存失败时不许静默丢数据：弹强提示让用户重试或明确放弃（D9）
    if (api.onFlush) {
      api.onFlush(function () {
        MM.save({ immediate: true }).then(function (ok) {
          if (ok) { try { window.close(); } catch (e) { /* 已在关闭 */ } return; }
          showSaveFailGate();
        });
      });
    }
    // 主进程一次性提示（第二实例触发时聚焦当前窗口等）
    if (api.onNotice) {
      api.onNotice(function (text) { U.toast(String(text || ''), true); });
    }
    U.$('#tgl-auto').checked = !!MM.state.config.synthesis.autoMerge;
    U.$('#tgl-review').checked = !!MM.state.config.synthesis.crossReview;

    MM.chat.bind();
    MM.settings.bind();
    MM.sessions.render();
    MM.chat.renderChips();
    MM.chat.renderTitle();
    MM.chat.renderAll();
    // 目录启动即取（主进程有 7 天缓存，每次运行只跨进程传一次）：预置模型单价已内置，
    // 自定义模型的花费估算依赖目录价，不打开设置页也要能显示
    if (!MM.state.catalog && api.getCatalog) {
      api.getCatalog().then(function (cat) {
        if (cat && MM.state) MM.state.catalog = cat;
      }).catch(function () { /* 离线：花费只对手填单价的模型可用 */ });
    }
  }

  const U = MM.util;

  let saveFailToastAt = 0;
  // 保存合帧（D7/E1）：一轮对话会触发 3~8 次全量保存，14MB 库每次 stringify 30ms 级。
  // 150ms 尾合帧把同窗口内的保存合并成一次；每次调用仍返回 promise，
  // 在"包含本调用数据的那次落盘"完成后 resolve——await MM.save() 语义不变。
  // immediate：关窗 flush 等必须立刻写盘的路径直通，不等合帧窗口
  let savePendingKind = 0; // 0=无 1=configOnly 2=全量（全量是 configOnly 的超集，取最大）
  let saveTimer = 0;
  let saveInFlight = false;
  const saveWaiters = [];
  let dirtyRetryTimer = 0;
  let dirtyRetryDelay = 3000;
  function buildSavePayload(kind) {
    // kind 0/2 都是全量：脏重试时即使没有新的保存排队，也要把内存里的数据写下去
    return kind === 1
      ? { config: MM.state.config }
      : { config: MM.state.config, sessions: MM.state.sessions };
  }
  function markSaveFail(e) {
    MM._dirty = true; // 写盘失败：置脏标记，退避重试与关窗强提示都依赖它
    const now = Date.now();
    if (now - saveFailToastAt > 5000) {
      saveFailToastAt = now;
      U.toast('保存失败：' + ((e && e.message) || e) + '（数据可能未写入磁盘）', true);
    }
    if (!dirtyRetryTimer) {
      dirtyRetryTimer = setTimeout(function () {
        dirtyRetryTimer = 0;
        if (MM._dirty) doFlushSave();
      }, dirtyRetryDelay);
      dirtyRetryDelay = Math.min(dirtyRetryDelay * 2, 30000); // 退避重试：3s → 6s → 12s → 24s → 30s
    }
  }
  async function doFlushSave() {
    if (saveInFlight) return;
    saveInFlight = true;
    const kind = MM._dirty ? 2 : savePendingKind;
    savePendingKind = 0;
    // 只 resolve 进入本次落盘的 waiter：await 期间新加入的留给下一次 flush——
    // 否则被"在途 flush"抢答 true，调用方以为数据已落盘（最坏路径：导入备份后
    // 主进程还没有旧密钥记录，回填不到，新密钥丢失）
    const mine = saveWaiters.splice(0, saveWaiters.length);
    let ok = false;
    try {
      await api.saveAll(buildSavePayload(kind));
      ok = true;
    } catch (e) {
      markSaveFail(e);
    }
    if (ok) {
      MM._dirty = false; dirtyRetryDelay = 3000;
      if (dirtyRetryTimer) { clearTimeout(dirtyRetryTimer); dirtyRetryTimer = 0; }
    }
    saveInFlight = false;
    for (const w of mine) w(ok);
    if (savePendingKind || saveWaiters.length) {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
      doFlushSave();
    }
    return ok;
  }
  MM.save = function (opts) {
    const kind = (opts && opts.configOnly) ? 1 : 2;
    savePendingKind = Math.max(savePendingKind, kind);
    return new Promise(function (resolve) {
      saveWaiters.push(resolve);
      if (opts && opts.immediate) {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
        doFlushSave();
      } else if (!saveTimer) {
        saveTimer = setTimeout(function () { saveTimer = 0; doFlushSave(); }, 150);
      }
    });
  };

  // 初始化失败时给出可见提示，而不是留下一个空白/半死的界面
  function showSaveFailGate() {
    if (document.getElementById('save-fail-gate')) return;
    // 闸门在等用户决策：撤销主进程 2.5s 的关窗兜底强关，否则闸门活不过它要防护的场景
    try { if (api.flushHeld) api.flushHeld(); } catch (e) { /* 通道异常时兜底定时器照旧 */ }
    const box = document.createElement('div');
    box.id = 'save-fail-gate';
    box.setAttribute('style', 'position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:rgba(30,26,20,.6);padding:24px;');
    const panel = document.createElement('div');
    panel.setAttribute('style', 'max-width:520px;width:100%;background:#fffdf9;color:#3d3929;border-radius:12px;padding:22px 24px;font-size:13px;line-height:1.7;box-shadow:0 18px 60px rgba(0,0,0,.35);');
    panel.innerHTML = '<h2 style="font-size:15px;margin:0 0 8px">保存失败，数据尚未写入磁盘</h2>' +
      '<p style="margin:0 0 12px;color:#6b675a">写盘失败（磁盘已满，或数据文件被杀毒软件/云同步占用？）。' +
      '此时关闭窗口会丢失本次的全部新内容。请先排查磁盘，再点「重试保存」。</p>';
    const row = document.createElement('div');
    const retry = document.createElement('button');
    retry.textContent = '重试保存';
    retry.setAttribute('style', 'background:#3d3929;color:#faf9f5;border:none;border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;margin-right:10px;');
    const giveup = document.createElement('button');
    giveup.textContent = '放弃更改并关闭';
    giveup.setAttribute('style', 'background:none;color:#8a3b2b;border:1px solid #c8c2b4;border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;');
    retry.addEventListener('click', function () {
      retry.disabled = true;
      retry.textContent = '保存中…';
      MM.save({ immediate: true }).then(function (ok) {
        if (ok) { try { window.close(); } catch (e) { /* 已在关闭 */ } return; }
        retry.disabled = false;
        retry.textContent = '重试保存';
      });
    });
    giveup.addEventListener('click', function () { try { window.close(); } catch (e) { /* 已在关闭 */ } });
    row.appendChild(retry);
    row.appendChild(giveup);
    panel.appendChild(row);
    box.appendChild(panel);
    document.body.appendChild(box);
  }

  function showFatalError(err) {
    const detail = String((err && (err.stack || err.message)) || err || '未知错误');
    console.error('[mmc] init error: ' + detail);
    if (document.getElementById('fatal-error')) return;
    const box = document.createElement('div');
    box.id = 'fatal-error';
    box.setAttribute('style', 'position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;background:rgba(30,26,20,.5);padding:24px;');
    const panel = document.createElement('div');
    panel.setAttribute('style', 'max-width:640px;width:100%;background:#fffdf9;color:#3d3929;border-radius:12px;padding:22px 24px;font-size:13px;line-height:1.7;box-shadow:0 18px 60px rgba(0,0,0,.35);');
    panel.innerHTML = '<h2 style="font-size:16px;margin:0 0 8px">应用初始化失败</h2>' +
      '<p style="margin:0 0 10px;color:#6b675a">数据文件可能已损坏或格式异常。请先备份 <code>%APPDATA%\\Jury\\</code> 下的 config.json 与 sessions\\ 目录，再重新加载；如需重置，可删除这些文件后重启（会话记录会丢失）。</p>';
    const pre = document.createElement('pre');
    pre.setAttribute('style', 'max-height:180px;overflow:auto;background:#f2f0e8;border-radius:8px;padding:10px;font-size:11px;white-space:pre-wrap;word-break:break-all;');
    pre.textContent = MM.util.stripEmoji(detail);
    const btn = document.createElement('button');
    btn.textContent = '重新加载';
    btn.setAttribute('style', 'margin-top:14px;background:#3d3929;color:#faf9f5;border:none;border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;');
    btn.addEventListener('click', function () { location.reload(); });
    panel.appendChild(pre);
    panel.appendChild(btn);
    box.appendChild(panel);
    document.body.appendChild(box);
  }

  document.addEventListener('DOMContentLoaded', function () {
    // init 是 async：必须用 .catch 接住异步抛错，try/catch 对 Promise 拒绝无效
    init().catch(showFatalError);
  });
})();
