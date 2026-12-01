'use strict';
// 统一的模型客户端：兼容 OpenAI Chat Completions 与 Anthropic Messages 两种 API 格式
// 支持流式(SSE)输出、reasoning 思考链、原生联网搜索开关、图片输入、模型列表、连通性测试
const images = require('./images');
const APP_VERSION = require('../../package.json').version;

const MAX_RESPONSE_CHARS = 10 * 1024 * 1024;

function normalizeBase(url) { return (url || '').trim().replace(/\/+$/, ''); }

// 支持 stream_options.include_usage 的预置服务商。
// 只对确认支持的服务商开启：自定义/自托管端点（Ollama、vLLM 等）传未知参数可能报错，
// Anthropic 格式自带 usage，不需要此参数。
const STREAM_USAGE_PROVIDERS = {
  deepseek: 1, moonshot: 1, dashscope: 1, zhipu: 1, openrouter: 1, openai: 1,
  // Google 官方 OpenAI 兼容层文档明确支持 stream_options.include_usage
  //（官方示例即用该参数取 chunk.usage，见 ai.google.dev/gemini-api/docs/openai）
  google: 1
};

function chatEndpoint(m) {
  const base = normalizeBase(m.baseUrl);
  if (m.fullUrl) return base; // 用户填的就是完整 URL
  if (m.apiFormat === 'anthropic') {
    return /\/v\d+$/.test(base) ? base + '/messages' : base + '/v1/messages';
  }
  if (/\/(chat\/completions|completions)$/.test(base)) return base;
  // Gemini 的 OpenAI 兼容端点形如 .../v1beta/openai，路径到此为止，直接接 /chat/completions
  if (/\/openai$/.test(base)) return base + '/chat/completions';
  return /\/v\d+$/.test(base) ? base + '/chat/completions' : base + '/v1/chat/completions';
}

function modelsEndpoint(m) {
  const base = normalizeBase(m.baseUrl);
  if (m.fullUrl) return base;
  if (/\/openai$/.test(base)) return base + '/models';
  return /\/v\d+$/.test(base) ? base + '/models' : base + '/v1/models';
}

function authHeaders(m) {
  const h = { 'Content-Type': 'application/json', 'User-Agent': 'Jury/' + APP_VERSION };
  const key = (m.apiKey || '').trim();
  if (m.apiFormat === 'anthropic') {
    h['x-api-key'] = key;
    h['anthropic-version'] = '2023-06-01';
  } else {
    h['Authorization'] = 'Bearer ' + key;
  }
  return h;
}

// OpenRouter 联网搜索通过模型 ID 加 :online 后缀实现
function requestModelId(m, searchOn) {
  if (searchOn && m.provider === 'openrouter' && !/:online$/.test(m.modelId)) {
    return m.modelId + ':online';
  }
  return m.modelId;
}

// 带图片引用的用户消息转成各家 API 的多部件 content。
// 路由由渲染层决定：多模态模型的消息带 images 数组（这里读文件转 base64 部件）；
// 纯文本模型的消息在渲染层就已把图中文字拼进 content，不会带 images 到这里。
function withImageParts(m, messages) {
  let touched = false;
  const out = messages.map(msg => {
    if (!msg || !Array.isArray(msg.images) || !msg.images.length) return msg;
    touched = true;
    const text = typeof msg.content === 'string' ? msg.content : '';
    const parts = [];
    if (text) parts.push({ type: 'text', text: text });
    let got = 0;
    for (const im of msg.images) {
      if (!im || !im.id) continue;
      const b = images.loadBase64(im.id, im.ext);
      if (!b) continue; // 文件被清理/换机器丢失：跳过这张图，文字兜底在下面
      got++;
      if (m.apiFormat === 'anthropic') {
        parts.push({ type: 'image', source: { type: 'base64', media_type: b.mime, data: b.base64 } });
      } else {
        parts.push({ type: 'image_url', image_url: { url: 'data:' + b.mime + ';base64,' + b.base64 } });
      }
    }
    if (!got) {
      // 图片文件全部缺失：退回纯文本（带上 OCR 文字），避免空 content 被服务端 400
      let fallback = text || '（图片文件已失效）';
      for (const im of msg.images) {
        if (im && im.text) fallback += '\n\n[图片 ' + (im.name || '') + ' 中的文字]\n' + im.text;
      }
      return { role: msg.role, content: fallback };
    }
    // 只发图没打字：补一句提示词，部分端点不接受全图片部件的 content
    if (!text) parts.unshift({ type: 'text', text: '请看图回答用户的问题' });
    return { role: msg.role, content: parts };
  });
  return touched ? out : messages;
}

// 新一代推理模型都已弃用 max_tokens，传了会 400：改用 max_completion_tokens。
// Kimi 仅 K3 起、OpenAI 的 GPT-5 起为限；其余服务商（含 OpenRouter 中转）仍用 max_tokens。
// 抽成共享函数：chatOnce（测试连接）沿用同一判定，不能各写一份。
function needsCompletionTokens(m) {
  return (m.provider === 'moonshot' && /^kimi-k3/i.test(m.modelId || '')) ||
         (m.provider === 'openai' && /^(gpt-5|gpt-6|o\d)/i.test(m.modelId || ''));
}

function buildBody(m, messages, opts) {
  const { stream, searchOn, includeUsage } = opts;
  messages = withImageParts(m, messages);
  if (m.apiFormat === 'anthropic') {
    const system = messages.filter(r => r.role === 'system').map(r => r.content).join('\n\n');
    const msgs = messages.filter(r => r.role !== 'system');
    const body = { model: m.modelId, max_tokens: Math.floor(m.maxTokens || 8192), messages: msgs, stream };
    if (system) body.system = system;
    return body;
  }
  const body = { model: requestModelId(m, searchOn), messages, stream };
  if (m.maxTokens) {
    if (needsCompletionTokens(m)) {
      body.max_completion_tokens = Math.floor(m.maxTokens);
    } else {
      body.max_tokens = Math.floor(m.maxTokens);
    }
  }
  // 流式用量统计：OpenAI 格式默认不在流里回 usage，需显式开启。
  // 预置服务商确认支持该参数，直接开启；自托管端点（LM Studio/vLLM/Ollama 等）
  // 同样遵循 OpenAI 语义、需要显式开启，否则流式永远拿不到 usage（token 恒 0）——
  // 由 streamChat 带 includeUsage 发送，端点对未知参数报 400/422 时降级重试一次。
  // Anthropic 格式自带 usage（message_start / message_delta），无需此参数。
  if (stream && m.apiFormat !== 'anthropic') {
    if (STREAM_USAGE_PROVIDERS[m.provider || m.id] || includeUsage) {
      body.stream_options = { include_usage: true };
    }
  }
  if (searchOn) {
    if (m.provider === 'dashscope') body.enable_search = true;           // 阿里百炼原生搜索
    if (m.provider === 'zhipu') {                                        // 智谱原生搜索工具
      body.tools = [{ type: 'web_search', web_search: { enable: true, search_result: false } }];
    }
  }
  return body;
}

async function readError(res) {
  return friendlyHttpError(res.status, await readDetail(res));
}

function retryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 529;
}

function retryDelay(res, attempt) {
  const header = res && res.headers && res.headers.get('retry-after');
  const seconds = header ? Number(header) : NaN;
  const until = header ? Date.parse(header) : NaN;
  const requested = Number.isFinite(seconds) ? seconds * 1000
    : (Number.isFinite(until) ? until - Date.now() : 800 * Math.pow(2, attempt - 1));
  // 不提前重试超过本轮等待上限的 Retry-After，交给用户稍后重试。
  return requested > 10000 ? null : Math.max(250, requested);
}

function waitRetry(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new Error('已停止')); return; }
    const timer = setTimeout(done, ms);
    function done() {
      if (signal) signal.removeEventListener('abort', abort);
      resolve();
    }
    function abort() {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(new Error('已停止'));
    }
    if (signal) signal.addEventListener('abort', abort, { once: true });
  });
}

// 带上限地读完响应体：JSON Content-Type 路径用。异常端点忽略 stream:true
// 返回超大 JSON 时，一次性 res.text() 会把主进程内存吃穿，这里读超即断
async function readTextCapped(res, max, onData) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    return { text: text.slice(0, max), truncated: new TextEncoder().encode(text).byteLength > max };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let out = '';
  let bytes = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (onData) onData();
      bytes += value.byteLength;
      out += dec.decode(value, { stream: true });
      if (bytes > max) {
        truncated = true;
        out = out.slice(0, max);
        break;
      }
    }
    if (!truncated) out += dec.decode();
    return { text: out, truncated: truncated };
  } finally {
    try { Promise.resolve(reader.cancel()).catch(function () {}); } catch (e) { /* 已断 */ }
    reader.releaseLock();
  }
}

// 把"完整 JSON 响应"归一成与流式一致的形状（兼容 OpenAI / Anthropic）。
// 部分兼容端点或代理会忽略 stream:true 直接返回完整 JSON，只按 SSE 解析会得到空白回答。
function textOf(v) {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(x => (typeof x === 'string' ? x : (x && x.text) || '')).join('');
  return '';
}
function extractFull(j, format) {
  const out = { content: '', reasoning: '', input: null, output: null, cached: null, error: '', finish: '', sources: null };
  if (!j || typeof j !== 'object') return out;
  if (format === 'anthropic') {
    for (const b of (Array.isArray(j.content) ? j.content : [])) {
      if (!b) continue;
      if (b.type === 'text' && b.text) out.content += b.text;
      else if (b.type === 'thinking' && b.thinking) out.reasoning += b.thinking;
    }
    const u = j.usage || {};
    // 与流式路径同口径：输入含缓存段（cache_creation + cache_read），
    // 否则同一请求走 JSON 回退时 input 偏小、命中率 = cached/input 会超 100%
    const cachedIn = (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    if (u.input_tokens != null) out.input = u.input_tokens + cachedIn;
    else if (cachedIn) out.input = cachedIn;
    if (u.output_tokens != null) out.output = u.output_tokens;
    if (u.cache_read_input_tokens != null) out.cached = u.cache_read_input_tokens;
    out.finish = mapStopReason(j.stop_reason);
  } else {
    const ch = (j.choices && j.choices[0]) || null;
    const msg = (ch && (ch.message || ch.delta)) || {};
    out.content = textOf(msg.content);
    out.reasoning = msg.reasoning_content || msg.reasoning || '';
    if (!out.content && ch && typeof ch.text === 'string') out.content = ch.text;
    if (ch && ch.finish_reason) out.finish = mapStopReason(ch.finish_reason);
    if (Array.isArray(msg.annotations)) out.sources = parseAnnotations(msg.annotations);
    const u = j.usage || {};
    if (u.prompt_tokens != null) out.input = u.prompt_tokens;
    if (u.completion_tokens != null) out.output = u.completion_tokens;
    if (out.input == null && u.input_tokens != null) out.input = u.input_tokens;
    if (out.output == null && u.output_tokens != null) out.output = u.output_tokens;
    if (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens != null) out.cached = u.prompt_tokens_details.cached_tokens;
  }
  const e = j.error;
  if (e) out.error = String(typeof e === 'string' ? e : (e.message || e.msg || JSON.stringify(e))).slice(0, 200);
  else if (!out.content && !out.reasoning && typeof j.message === 'string') out.error = j.message.slice(0, 200);
  return out;
}

// 统一的终止原因词汇表：length=被 max_tokens 截断、content_filter=被内容安全拦截、
// 其他（stop/end_turn 等）为正常结束，返回空串不标记
function mapStopReason(reason) {
  const r = String(reason || '');
  if (r === 'length' || r === 'max_tokens') return 'length';
  if (r === 'content_filter' || r === 'refusal' || r === 'safety') return 'content_filter';
  return '';
}

// 解析搜索引用注回（OpenAI/OpenRouter 的 delta.annotations）：
// 形态有 {url_citation:{url,title}} 与平铺 {url,title} 两种，按 http(s) 白名单过滤
function parseAnnotations(list) {
  const out = [];
  const seen = new Set();
  for (const a of (Array.isArray(list) ? list : [])) {
    const c = (a && a.url_citation) || a || {};
    let url;
    try {
      const u = new URL(String(c.url || '').trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      u.hash = '';
      url = u.pathname === '/' && !u.search ? u.origin : u.toString();
    } catch (e) { continue; }
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url: url, title: String(c.title || url).slice(0, 200) });
    if (out.length >= 8) break;
  }
  return out.length ? out : null;
}

// 流式对话。onEvent({type:'delta'|'reasoning', text})
async function streamChat(m, messages, opts) {
  const { searchOn, signal, onEvent } = opts;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) throw new Error('已停止');
    signal.addEventListener('abort', onAbort, { once: true });
  }
  // 空闲超时：连接建立后每收到数据就重置；连续 120 秒无任何数据则中断
  let idleTimer = null;
  let abortedByTimeout = false;
  const bumpIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { abortedByTimeout = true; ctrl.abort(); }, 120000);
  };
  bumpIdle();
  let content = '', reasoning = '';
  // 终止原因：length=截断、content_filter=内容安全拦截；界面据此提示"这不是完整回答"
  let finish = '';
  // token 用量：各服务商字段名不同，统一归一成 {input, output}；无法取得时为 null，界面就不显示。
  // cached = 命中缓存的输入段（OpenAI prompt_tokens_details.cached_tokens / Anthropic cache_read_input_tokens），
  // 仅为用量统计面板服务，取不到时不设该字段
  let usage = null;
  let activeReader = null; // 读流异常/错误帧抛出时 cancel 掉，连接不滞留
  const noteUsage = (inp, out, cached) => {
    if (inp == null && out == null && cached == null) return;
    const prev = usage || {};
    usage = {
      input: prev.input || 0,
      output: prev.output || 0
    };
    if (prev.cached != null) usage.cached = prev.cached;
    if (inp != null) usage.input = Math.max(usage.input, Math.floor(inp));
    if (out != null) usage.output = Math.max(usage.output, Math.floor(out));
    if (cached != null) usage.cached = Math.max(usage.cached || 0, Math.floor(cached));
  };
  try {
    let res;
    // 自托管端点先带 stream_options 试（拿流式 usage）；被 400/422 拒绝说明端点不认
    // 该参数，去掉后重试一次。预置服务商确认支持，不走降级
    const presetUsage = !!STREAM_USAGE_PROVIDERS[m.provider || m.id];
    const tryUsage = !presetUsage && m.apiFormat !== 'anthropic';
    const doFetch = (withUsage) => fetch(chatEndpoint(m), {
      method: 'POST',
      headers: authHeaders(m),
      body: JSON.stringify(buildBody(m, messages, { stream: true, searchOn, includeUsage: withUsage })),
      signal: ctrl.signal, redirect: 'error'
    });
    const netErr = e => {
      if (abortedByTimeout) return new Error('连接超时：服务器 120 秒未响应');
      if (signal && signal.aborted) return new Error('已停止');
      return new Error('网络请求失败：' + (e.cause && e.cause.message || e.message));
    };
    let withUsage = tryUsage;
    let attempts = 0;
    for (;;) {
      try {
        res = await doFetch(withUsage);
      } catch (e) {
        if (signal && signal.aborted) throw new Error('已停止');
        const transientNetwork = !abortedByTimeout && ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'].includes(e && e.cause && e.cause.code);
        if (transientNetwork && attempts < 2) {
          attempts++;
          await waitRetry(800 * Math.pow(2, attempts - 1), ctrl.signal);
          continue;
        }
        throw netErr(e);
      }
      if (!res.ok && withUsage && (res.status === 400 || res.status === 422)) {
        const detail = await readDetail(res);
        if (!/stream_options|include_usage/i.test(detail)) throw new Error(friendlyHttpError(res.status, detail));
        // 自托管端点不认 stream_options 时，去掉参数后重试；这是能力降级，不计入临时错误重试次数。
        try { Promise.resolve(res.body && res.body.cancel()).catch(function () {}); } catch (e) { /* 已断 */ }
        withUsage = false;
        continue;
      }
      if (retryableStatus(res.status) && attempts < 2) {
        const delay = retryDelay(res, attempts + 1);
        if (delay == null) break;
        try { Promise.resolve(res.body && res.body.cancel()).catch(function () {}); } catch (e) { /* 已断 */ }
        attempts++;
        await waitRetry(delay, ctrl.signal);
        continue;
      }
      break;
    }
    bumpIdle();
    if (!res.ok) throw new Error(await readError(res));
    if (!res.body) throw new Error('服务端返回了空响应（无响应体）');

    const dec = new TextDecoder();
    let buf = '';
    let sawData = false; // 是否出现过 SSE 的 data: 行
    let sawEnd = false;
    let rawText = '';    // 未知 Content-Type 时用于回退成"完整 JSON"解析
    let rawTruncated = false; // 回退缓冲是否因超限被截断（报错文案要与截断对应）
    // 单行 SSE 处理；抽成函数是为了流结束时能处理最后一行（可能没有换行结尾）
    const handleLine = (line) => {
      if (!line.startsWith('data:')) return;
      sawData = true;
      const data = line.slice(5).trim();
      if (!data) return;
      if (data === '[DONE]') { sawEnd = true; return; }
      let j;
      try { j = JSON.parse(data); } catch (e) { throw new Error('流式响应数据格式无效，已保留收到的部分回答'); }

      if (m.apiFormat === 'anthropic') {
        if (j.type === 'message_stop' || (j.type === 'message_delta' && j.delta && j.delta.stop_reason)) sawEnd = true;
        if (j.type === 'content_block_delta') {
          const d = j.delta || {};
          if (d.type === 'text_delta' && d.text) { content += d.text; onEvent({ type: 'delta', text: d.text }); }
          else if (d.type === 'thinking_delta' && d.thinking) { reasoning += d.thinking; onEvent({ type: 'reasoning', text: d.thinking }); }
        } else if (j.type === 'message_start') {
          // Anthropic 的 usage 分两次到：起点只有输入，终点才有输出，需要累加。
          // 缓存命中段也按输入计费（服务端自动缓存时 input_tokens 不含缓存部分），
          // 不加会把输入用量算少；两个字段都没有时回退 input_tokens
          const u = j.message && j.message.usage;
          if (u) {
            const cachedIn = (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
            noteUsage(u.input_tokens != null ? u.input_tokens + cachedIn : (cachedIn || null), u.output_tokens,
              u.cache_read_input_tokens != null ? u.cache_read_input_tokens : null);
          }
        } else if (j.type === 'message_delta') {
          const u = j.usage;
          if (u) {
            // 网关剥离 message_start.usage 时，缓存字段只出现在 delta：同样并入输入并带上 cached
            const cachedIn = (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
            noteUsage(u.input_tokens != null ? u.input_tokens + cachedIn : (cachedIn || null), u.output_tokens,
              u.cache_read_input_tokens != null ? u.cache_read_input_tokens : null);
          }
          if (j.delta && j.delta.stop_reason) finish = mapStopReason(j.delta.stop_reason);
        } else if (j.type === 'error') {
          throw new Error(j.error && j.error.message || '流式返回错误');
        }
      } else {
        // 网关（one-api/new-api 类）会把上游失败以 SSE 错误帧转发：不拦住会出现
        // "✓ 完成"的空白回答——sawData 已置 true，结尾的空内容检查不会触发
        if (j.error) {
          const em = j.error;
          throw new Error(String(typeof em === 'string' ? em : (em.message || em.msg || JSON.stringify(em))).slice(0, 200));
        }
        // 用量可能出现在任意 chunk（多数服务商只在最后一块），覆盖而非累加。
        // Bedrock 兼容层等端点用 input_tokens/output_tokens 命名，一并兼容
        if (j.usage) {
          const u = j.usage;
          noteUsage(u.prompt_tokens != null ? u.prompt_tokens : u.input_tokens,
                    u.completion_tokens != null ? u.completion_tokens : u.output_tokens,
                    u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens != null
                      ? u.prompt_tokens_details.cached_tokens : null);
        }
        const ch = j.choices && j.choices[0];
        if (!ch) return;
        if (ch.finish_reason) { sawEnd = true; finish = mapStopReason(ch.finish_reason); }
        const d = ch.delta || ch.message || {}; // 个别网关整段只发一个 message 形态的帧
        const ctext = typeof d.content === 'string' ? d.content : textOf(d.content);
        if (ctext) { content += ctext; onEvent({ type: 'delta', text: ctext }); }
        const r = d.reasoning_content != null ? d.reasoning_content : d.reasoning;
        if (r) { reasoning += r; onEvent({ type: 'reasoning', text: r }); }
        // 原生搜索/联网模型的引用注回（OpenRouter url_citation 等）：转成来源列表给界面
        if (Array.isArray(d.annotations)) {
          const srcs = parseAnnotations(d.annotations);
          if (srcs) onEvent({ type: 'sources', sources: srcs });
        }
      }
    };

    // 明确是 JSON：一次性读完按完整响应解析（有些端点会忽略 stream:true）。
    // 响应体读取设与流式回退相同的 10MB 上限：异常端点返回超大 JSON 时不能无限吃内存
    const ctype = String(res.headers.get('content-type') || '').toLowerCase();
    if (ctype.indexOf('json') >= 0 && ctype.indexOf('event-stream') < 0) {
      const body = await readTextCapped(res, MAX_RESPONSE_CHARS, bumpIdle);
      if (body.truncated) throw new Error('服务端响应超过 10MB，已中止解析');
      const text = body.text;
      let full = null;
      try { full = extractFull(JSON.parse(text), m.apiFormat); } catch (e) { full = null; }
      if (full) {
        if (!full.content && !full.reasoning) {
          throw new Error(full.error ? '服务端返回错误：' + full.error : '服务端未返回任何内容（响应格式无法识别）');
        }
        if (full.content) { content = full.content; onEvent({ type: 'delta', text: full.content }); }
        if (full.reasoning) { reasoning = full.reasoning; onEvent({ type: 'reasoning', text: full.reasoning }); }
        if (full.sources) onEvent({ type: 'sources', sources: full.sources });
        if (full.finish) finish = full.finish;
        noteUsage(full.input, full.output, full.cached);
        return { content, reasoning, usage, finish };
      }
      // 不是 JSON：按 SSE 文本继续解析（有些端点 Content-Type 写错）。
      // 此时 full 必为 null（上面 if (full) 已 return），usage 由 handleLine 的
      // 流式记账收取，这里不能再引用 full——audit3 曾在此写 noteUsage(full.input…)
      // 导致该路径必然 TypeError，把已流出的正文整卡替换成错误
      for (const line of text.split('\n')) handleLine(line.trim());
      if (!content && !reasoning && !sawData) throw new Error('服务端未返回任何内容（响应格式无法识别）');
      if (!content && !reasoning) throw new Error('服务端未返回任何内容（可能被网关拦截或上游出错）');
      if (sawData && !sawEnd) finish = 'interrupted';
      return { content, reasoning, usage, finish };
    }

    // 流式读取（Content-Type 是 event-stream，或未声明为 JSON）
    const reader = res.body.getReader();
    activeReader = reader;
    let responseBytes = 0;
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (e) {
        // 超时/用户停止交给外层统一处理；其余情况（连接被重置等）给中文提示
        if (abortedByTimeout || (signal && signal.aborted) || /abort/i.test(String(e && e.name))) throw e;
        throw new Error('流式传输中断：' + ((e && e.message) || e));
      }
      const { done, value } = chunk;
      if (done) break;
      responseBytes += value.byteLength;
      if (responseBytes > MAX_RESPONSE_CHARS) throw new Error('服务端响应超过 10MB，已中止接收');
      bumpIdle(); // 收到数据，重置空闲计时
      const text = dec.decode(value, { stream: true });
      buf += text;
      // 单行缓冲同样设上限：异常端点持续发数据但永不出换行时不能无限吃内存
      if (buf.length > MAX_RESPONSE_CHARS) throw new Error('服务端响应异常：单帧数据超过 10MB，已中止');
      // 回退解析缓冲设上限：异常端点一直不发 data: 行时不能无限吃内存
      //（正常聊天 JSON 远小于 10MB；超限后按截断文本走既有的解析失败路径）
      if (!sawData && rawText.length < MAX_RESPONSE_CHARS) rawText += text;
      else if (!sawData) rawTruncated = true;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        handleLine(line);
      }
    }
    if (buf.trim()) handleLine(buf.trim()); // 末尾无换行的最后一条数据
    // Content-Type 缺失/写错且整段没有 data: 行：可能是被当成流的完整 JSON
    if (!content && !reasoning && !sawData && rawText.trim()) {
      let full = null;
      try { full = extractFull(JSON.parse(rawText), m.apiFormat); } catch (e) { full = null; }
      if (full && (full.content || full.reasoning)) {
        if (full.content) { content = full.content; onEvent({ type: 'delta', text: full.content }); }
        if (full.reasoning) { reasoning = full.reasoning; onEvent({ type: 'reasoning', text: full.reasoning }); }
        if (full.sources) onEvent({ type: 'sources', sources: full.sources });
        if (full.finish) finish = full.finish;
        noteUsage(full.input, full.output, full.cached); // 与 JSON 路径同口径：cached 不能丢
      } else if (full && full.error) {
        throw new Error('服务端返回错误：' + full.error);
      }
    }
    if (!content && !reasoning && !sawData && rawTruncated) throw new Error('服务端响应超过 10MB，已中止解析');
    if (!content && !reasoning && !sawData) throw new Error('服务端未返回任何内容（响应格式无法识别）');
    // 出现过 data: 帧但没有任何正文：上游失败被网关吞成空流，不能显示"✓ 完成"的空回答
    if (!content && !reasoning) throw new Error('服务端未返回任何内容（可能被网关拦截或上游出错）');
    if (sawData && !sawEnd) finish = 'interrupted';
    return { content, reasoning, usage, finish };
  } catch (e) {
    if (abortedByTimeout) {
      const err = new Error('连接超时：服务器超过 120 秒没有返回数据，已中断'); err.usage = usage; throw err;
    }
    if ((signal && signal.aborted) || /abort/i.test(String(e && e.name))) {
      // 已停止也要把已产生的 token 用量带出去，界面才能对半截回答显示统计
      const err = new Error('已停止'); err.stopped = true; err.usage = usage; throw err;
    }
    e.usage = usage;
    throw e;
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    if (signal) signal.removeEventListener('abort', onAbort);
    // 异常路径（错误帧抛出、读流中断）cancel 读端：连接不滞留到 GC。
    // 流已 errored 时 cancel() 返回 rejected promise，必须接住，否则每次断流/停止
    // 都会在主进程产生一条 unhandledRejection
    try { if (activeReader) Promise.resolve(activeReader.cancel()).catch(function () {}); } catch (err) { /* 流已结束 */ }
  }
}

function friendlyHttpError(status, detail) {
  const map = {
    400: '请求格式被拒绝',
    401: 'API Key 无效或未填写',
    402: '账户余额不足',
    403: '无权限访问该模型',
    404: '接口地址或模型 ID 不存在',
    413: '输入内容超过模型上下文长度',
    422: '请求参数不合法',
    429: '触发限流，请稍后重试',
    500: '服务端内部错误',
    502: '服务端网关错误',
    503: '服务端繁忙/过载，请稍后重试',
    504: '服务端超时，请稍后重试',
    529: '服务端过载（Anthropic 官方过载码），请稍后重试'
  };
  const hint = map[status] || '请求失败';
  return hint + '（HTTP ' + status + '）' + (detail ? '：' + detail : '');
}

// 非流式单次对话（用于测试连接）；503/429 自动重试
async function chatOnce(m) {
  const maxAttempts = 3;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 45000);
    try {
      const body = buildBody(m, [{ role: 'user', content: '你好' }], { stream: false, searchOn: false });
      // 测试连接的模型对象不带 maxTokens，buildBody 不会写 token 字段；这里按同一判定补上，
      // 不能盲设 max_tokens——kimi-k3 / gpt-5* 只认 max_completion_tokens，盲设必 400
      if (m.apiFormat !== 'anthropic') {
        if (needsCompletionTokens(m)) body.max_completion_tokens = 100;
        else body.max_tokens = 100;
      }
      const res = await fetch(chatEndpoint(m), {
        method: 'POST', headers: authHeaders(m), body: JSON.stringify(body), signal: ctrl.signal, redirect: 'error'
      });
      if (!res.ok) {
        const err = new Error(friendlyHttpError(res.status, (await readDetail(res))));
        err.status = res.status;
        err.retryDelay = retryDelay(res, attempt);
        throw err;
      }
      const responseBody = await readTextCapped(res, MAX_RESPONSE_CHARS);
      if (responseBody.truncated) throw new Error('服务端响应超过 10MB，已中止解析');
      const rawBody = responseBody.text;
      let j;
      try { j = JSON.parse(rawBody); }
      catch (e2) {
        // 200 + 网关错误页（HTML/纯文本）时英文 SyntaxError 会直接漏到界面
        throw new Error('响应不是有效 JSON（可能为网关错误页）：' + rawBody.slice(0, 100));
      }
      const full = extractFull(j, m.apiFormat);
      if (full.error) throw new Error('服务端返回错误：' + full.error);
      if (!full.content && !full.reasoning) throw new Error('服务端未返回任何内容（响应格式无法识别）');
      if (m.apiFormat === 'anthropic') {
        const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
        if (text) return text;
        const think = (j.content || []).filter(b => b.type === 'thinking').map(b => b.thinking).join('');
        if (think) return '(模型只返回了思考过程，未输出正文，可正常使用)';
        return '(空回复)';
      }
      const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
      if (msg.content) return msg.content;
      if (msg.reasoning_content || msg.reasoning) {
        return '(模型只返回了思考过程，未输出正文，可正常使用)';
      }
      return '(空回复)';
    } catch (e) {
      // 超时被 abort 时给中文提示，不要把英文 AbortError 直接抛给界面
      const timedOut = e && (e.name === 'AbortError' || /abort/i.test(String(e.name)));
      const err = timedOut ? new Error('连接超时：服务器 45 秒未响应') : e;
      lastErr = err;
      // 仅对服务端繁忙/限流重试；参数/鉴权错误重试无意义（529 是 Anthropic 官方过载码）
      const retryable = err.status === 503 || err.status === 429 || err.status === 502 || err.status === 504 || err.status === 529;
      if (!retryable || attempt === maxAttempts || err.retryDelay == null) throw err;
      await waitRetry(err.retryDelay);
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastErr;
}

async function readDetail(res) {
  try {
    const body = await readTextCapped(res, MAX_RESPONSE_CHARS);
    if (body.truncated) return '服务端响应超过 10MB';
    const t = body.text;
    try {
      const j = JSON.parse(t);
      return String((j.error && (j.error.message || j.error.msg)) || j.message || t).slice(0, 160);
    } catch (e2) { return t.slice(0, 160); }
  } catch (e) { return ''; }
}

// 拉取模型 ID 列表；OpenRouter 等接口附带元数据（上下文长度、多模态）时一并返回
async function listModels(m) {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 20000);
  try {
    let res;
    try {
      res = await fetch(modelsEndpoint(m), { method: 'GET', headers: authHeaders(m), signal: ctrl.signal, redirect: 'error' });
    } catch (e) {
      if (e && (e.name === 'AbortError' || /abort/i.test(String(e.name)))) throw new Error('连接超时：服务器 20 秒未响应');
      throw new Error('网络请求失败：' + ((e.cause && e.cause.message) || e.message));
    }
    if (!res.ok) throw new Error(await readError(res));
    const body = await readTextCapped(res, MAX_RESPONSE_CHARS);
    if (body.truncated) throw new Error('服务端响应超过 10MB，已中止解析');
    let j;
    try { j = JSON.parse(body.text); }
    catch (e) { throw new Error('模型列表响应不是有效 JSON'); }
    const arr = Array.isArray(j.data) ? j.data : (Array.isArray(j.models) ? j.models : []);
    // Gemini OpenAI 兼容层的 /models 返回形如 models/gemini-xxx 的 id：
    // 不剥前缀会被选中后原样发给 chat 端点导致 404
    const stripModelsPrefix = /generativelanguage\.googleapis\.com/i.test(m.baseUrl || '');
    const seen = new Set();
    const out = [];
    for (const x of arr) {
      if (!x || typeof x !== 'object') continue; // 网关可能在列表里混入 null：不能拖垮整个列表
      let id = typeof x.id === 'string' ? x.id : (typeof x.name === 'string' ? x.name : '');
      if (stripModelsPrefix && /^models\//.test(id)) id = id.slice('models/'.length);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const item = { id };
      if (x.context_length) item.context = x.context_length;
      else if (x.max_context_length) item.context = x.max_context_length;
      else if (x.context_window) item.context = x.context_window;
      const mods = x.architecture && x.architecture.input_modalities;
      if (Array.isArray(mods) && mods.length) item.multimodal = mods.indexOf('image') >= 0;
      out.push(item);
    }
    out.sort((a, b) => (a.id < b.id ? -1 : 1));
    return out;
  } finally { clearTimeout(timeout); }
}

module.exports = { streamChat, chatOnce, listModels };
