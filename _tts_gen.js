/* 批量合成《道德经》81 章音频（阿里云百炼 Qwen3-TTS）
 * 用法：
 *   DASHSCOPE_API_KEY=sk-xxx node _tts_gen.js                # 全量合成
 *   DASHSCOPE_API_KEY=sk-xxx node _tts_gen.js --voice Serena # 指定音色
 *   node _tts_gen.js --list                                   # 列出部分可用音色（仍需 key）
 * 特性：断点续跑（已有文件跳过）、失败重试、mp3 失败自动降级 wav
 */
const fs = require("fs");
const path = require("path");

const DIR = __dirname;
const OUT = path.join(DIR, "audio");
const API = "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const KEY = process.env.DASHSCOPE_API_KEY || "";
const DEFAULT_VOICE = "Serena"; // 温柔小姐姐，适合修身诵读；可换 Cherry/Ethan 等

const args = process.argv.slice(2);
const argVal = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const VOICE = argVal("--voice") || DEFAULT_VOICE;

/* 从 index.html 提取 81 章数据 */
function loadChapters() {
  const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
  const m = html.match(/window\.DDJ\s*=\s*(\{[\s\S]*?\n\};)/);
  if (!m) throw new Error("未能在 index.html 中找到 DDJ 数据");
  var obj;
  eval("obj = " + m[1]);
  return obj.chapters;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function synth(n, text, voice) {
  const trials = [
    { params: { format: "mp3", sample_rate: 24000 }, ext: "mp3" },
    { params: null, ext: "wav" }
  ];
  for (const t of trials) {
    const body = { model: "qwen3-tts-flash", input: { text, voice, language_type: "Chinese" } };
    if (t.params) body.parameters = t.params;
    let res, j;
    try {
      res = await fetch(API, {
        method: "POST",
        headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      j = await res.json();
    } catch (e) {
      console.error(`    [net] ${n} 请求异常: ${e.message}`);
      return false;
    }
    if (res.ok && j.output && j.output.audio && j.output.audio.url) {
      try {
        const buf = Buffer.from(await (await fetch(j.output.audio.url)).arrayBuffer());
        // 按内容识别真实格式（API 可能忽略 format 参数返回 wav）
        const magic = buf.length > 12 ? buf.slice(0, 4).toString("ascii") : "";
        const ext = magic === "RIFF" ? "wav" : "mp3";
        fs.writeFileSync(path.join(OUT, "ch" + String(n).padStart(2, "0") + "." + ext), buf);
        return true;
      } catch (e) {
        console.error(`    [dl] ${n} 下载失败: ${e.message}`);
        return false;
      }
    }
    const msg = (j.message || JSON.stringify(j)).slice(0, 160);
    console.error(`    [api] ${n} 失败(${t.ext}): ${msg}`);
    // 参数类错误直接降级 wav；其他错误（如额度/鉴权）重试无意义
    if (!/param|format|attribute/i.test(JSON.stringify(j))) return false;
    await sleep(800);
  }
  return false;
}

async function main() {
  if (args.includes("--list")) {
    const voices = ["Cherry 千悦-阳光小姐姐", "Serena 苏瑶-温柔小姐姐", "Ethan 尘旭-男主播",
      "Chelsie 千雪-轻快", "Momo 茉兔-俏皮"];
    console.log("常用音色（--voice 后跟英文名）:\n  " + voices.join("\n  "));
    return;
  }
  if (!KEY) { console.error("缺少 API Key：请设置环境变量 DASHSCOPE_API_KEY=sk-xxx"); process.exit(1); }
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

  const chapters = loadChapters();
  const from = parseInt(argVal("--from") || "1", 10);
  const to = parseInt(argVal("--to") || "81", 10);
  let ok = 0, skip = 0, fail = 0;

  console.log(`音色=${VOICE}  范围=${from}-${to}  输出=${OUT}`);
  for (const c of chapters) {
    if (c.n < from || c.n > to) continue;
    const exists = ["mp3", "wav"].some(e => fs.existsSync(path.join(OUT, `ch${String(c.n).padStart(2, "0")}.${e}`)));
    if (exists && !args.includes("--redo")) { skip++; console.log(`[${c.n}/81] 已存在，跳过`); continue; }
    let done = false;
    for (let attempt = 1; attempt <= 3 && !done; attempt++) {
      process.stdout.write(`[${c.n}/81] 第 ${c.t}（尝试${attempt}）… `);
      done = await synth(c.n, c.text, VOICE);
      if (done) { ok++; console.log("完成"); }
      else await sleep(1500);
    }
    if (!done) { fail++; console.log(`  ✗ 第${c.n}章失败，可加 --from ${c.n} 重跑`); }
  }
  console.log(`\n完成：成功 ${ok}，跳过 ${skip}，失败 ${fail}`);
  if (fail) console.log(`重试失败章节：DASHSCOPE_API_KEY=${KEY.slice(0, 4)}*** node _tts_gen.js --from <章号> --to <章号>`);
}

main().catch(e => { console.error(e); process.exit(1); });
