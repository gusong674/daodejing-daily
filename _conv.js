/* 将 audio/*.wav 批量转码为 mp3（96kbps mono），完成后删除 wav */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

// lamejs 完整闭包版：用 vm 加载以获得全部内部符号
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(require.resolve("lamejs/lame.all.js"), "utf8"), sandbox);
const lamejs = sandbox.lamejs;

const DIR = path.join(__dirname, "audio");
const BLOCK = 1152;

function parseWav(buf) {
  let off = 12, channels = 1, sampleRate = 24000, bits = 16, dataStart = 0, dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt ") {
      const f = off + 8;
      channels = buf.readUInt16LE(f + 2);
      sampleRate = buf.readUInt32LE(f + 4);
      bits = buf.readUInt16LE(f + 14);
    } else if (id === "data") {
      dataStart = off + 8;
      // Qwen 生成的 wav 中 data size 字段不可靠，按文件剩余长度取数据
      dataLen = buf.length - dataStart;
      break;
    }
    off += 8 + size + (size % 2);
  }
  return { channels, sampleRate, bits, dataStart, dataLen };
}

function toMp3(wavPath, mp3Path) {
  const buf = fs.readFileSync(wavPath);
  const w = parseWav(buf);
  const nSamples = Math.floor(w.dataLen / (w.bits / 8) / w.channels);
  const pcm = new Int16Array(nSamples * w.channels);
  for (let i = 0; i < nSamples * w.channels; i++) {
    let v;
    if (w.bits === 16) v = buf.readInt16LE(w.dataStart + i * 2);
    else if (w.bits === 24) v = (buf.readInt16LE(w.dataStart + i * 3 + 1));
    else v = buf.readInt16LE(w.dataStart + i * 2);
    pcm[i] = v;
  }
  const enc = new lamejs.Mp3Encoder(w.channels, w.sampleRate, 96);
  const out = [];
  const left = pcm.subarray ? pcm : new Int16Array(pcm);
  const right = null;
  for (let i = 0; i < nSamples; i += BLOCK) {
    const end = Math.min(i + BLOCK, nSamples);
    let l = left.subarray(i, end), r = null;
    if (w.channels === 2) r = null; // Qwen 输出为单声道，stereo 按单声道处理主声道
    if (l.length < BLOCK) {
      const lp = new Int16Array(BLOCK); lp.set(l);
      l = lp;
    }
    const m = w.channels === 2 ? enc.encodeBuffer(l, l) : enc.encodeBuffer(l);
    if (m.length > 0) out.push(Buffer.from(m));
  }
  const endBuf = enc.flush();
  if (endBuf.length > 0) out.push(Buffer.from(endBuf));
  fs.writeFileSync(mp3Path, Buffer.concat(out));
  return { nSamples, sampleRate: w.sampleRate, channels: w.channels };
}

const wavs = fs.readdirSync(DIR).filter(f => f.endsWith(".wav")).sort();
let total = 0;
console.log("待转码:", wavs.length);
for (const f of wavs) {
  const base = f.replace(/\.wav$/, "");
  const mp3 = path.join(DIR, base + ".mp3");
  try {
    const r = toMp3(path.join(DIR, f), mp3);
    const sz = fs.statSync(mp3).size;
    total += sz;
    console.log(`${base}: ${(sz / 1024).toFixed(0)}KB (${r.channels}ch ${r.sampleRate}Hz ${r.nSamples}样本)`);
    fs.unlinkSync(path.join(DIR, f)); // 删除源 wav
  } catch (e) {
    console.log(`${base}: 失败 ${e.message}`);
  }
}
console.log("mp3 总计:", (total / 1024 / 1024).toFixed(1) + "MB");
