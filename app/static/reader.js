"use strict";

/* 读谱页：键盘逐格/逐起音导航、声部切换保位、轮询同步与"变化才播报"。 */

const $ = (id) => document.getElementById(id);
const Core = window.ReaderCore;

const POLL_MS = 1000;

let song = null;               // 最近一次收到的谱（无谱为 null）
let songKey = null;            // instance + songId，标识"同一首谱"
let voice = "A";
let grid = 0;
let lastSpoken = null;         // 上次主动播报的文本（用于变化检测）
let lastSeenRevision = null;
let pollTimer = null;
let lastAppliedText = null;    // 当前格最近一次渲染出的朗读文本（用于对比更新前后）
let announceCount = 0;         // 主动播报次数（自测用）

/* ---------------------------------------------------------------- 屏幕与播报 */

/** 视觉区只负责显示当前位置，不作为实时区，避免每次按键都被读屏重复整段朗读。 */
function paint() {
  $("voiceA").setAttribute("aria-pressed", String(voice === "A"));
  $("voiceB").setAttribute("aria-pressed", String(voice === "B"));
  if (!song) {
    $("position").textContent = "无谱";
    $("reading").textContent = "还没有收到谱。录入或改谱后会自动出现。";
    $("songMeta").textContent = "";
    lastAppliedText = null;
    return;
  }
  const r = Core.readingFor(song, voice, grid);
  $("position").textContent = `第 ${r.grid} 格 · ${Core.VOICE_NAME[r.voice]}（共 ${song.totalGrids} 格）`;
  $("reading").textContent = r.text;
  lastAppliedText = r.text;
  const lockedCount = (song.locked || []).filter(Boolean).length;
  $("songMeta").textContent =
    `《${song.lyrics.join("")}》共 ${song.lyrics.length} 字，` +
    `${song.sharedOnsets.length} 个共有起拍` + (lockedCount ? `，${lockedCount} 字已锁定` : "");
}

/** 主动播报：只有文本确实变化才写入实时区。返回是否播报。 */
function announce(text, { force = false } = {}) {
  if (!force && text === lastSpoken) return false;
  lastSpoken = text;
  announceCount += 1;
  const live = $("speech");
  // 先清空再写入，保证相同文本（例如重读）也能被读屏再次读出
  clearTimeout(live._timer);
  live.textContent = "";
  live._timer = setTimeout(() => { live.textContent = text; }, 20);
  return true;
}

/** 键盘动作后集中刷新：同一帧内连按只取最终位置播报一次（每格文本都不同）。 */
function requestReading() {
  paint();
  if (!song) return;
  clearTimeout(requestReading._t);
  requestReading._t = setTimeout(() => {
    if (!song) return;
    announce(Core.readingFor(song, voice, grid).text, { force: true });
  }, 60);
}

/* ---------------------------------------------------------------- 导航 */

function moveGrid(delta) {
  if (!song) return;
  const next = Core.clampGrid(song, grid + delta);
  if (next === grid) {
    // 到边界：明确说"已经是第一/最后一格"，再读当前格，不静默
    announce(`已经是${delta < 0 ? "第一" : "最后一"}格。` +
             Core.readingFor(song, voice, grid).text, { force: true });
    return;
  }
  grid = next;
  requestReading();
}

function moveOnset(forward) {
  if (!song) return;
  const target = forward ? Core.nextOnset(song, voice, grid) : Core.prevOnset(song, voice, grid);
  if (target == null) {
    announce(`${forward ? "已经是本声部最后一个" : "已经是本声部第一个"}音符起点。` +
             Core.readingFor(song, voice, grid).text, { force: true });
    return;
  }
  grid = target;
  requestReading();
}

function setVoice(v) {
  if (!song || (v !== "A" && v !== "B")) return;
  voice = v;               // 格号原样保留
  requestReading();
}

/* ---------------------------------------------------------------- 同步 */

function applyState(state) {
  const key = state ? `${state.instance}/${state.songId}` : null;
  const sameSong = key !== null && key === songKey;
  const wasEmpty = song === null;

  if (!state) {
    if (!wasEmpty) {
      song = null;
      songKey = null;
      grid = 0;
      voice = "A";
      lastSpoken = null;
      paint();
      announce("无谱。助教尚未录入，或已清空。", { force: true });
    } else {
      paint();
    }
    return;
  }

  song = state;
  songKey = key;
  if (!sameSong) {
    // 重新录入（换了 songId）或服务重启：当作一首新谱，从第 0 格读起
    grid = 0;
    lastSpoken = null;
    lastSeenRevision = state.revision;
    paint();
    announce(Core.readingFor(song, voice, grid).text, { force: true });
    return;
  }

  // 同一首谱的更新：留在团员此刻的格与声部，只调整越界的格号
  const prevGrid = grid;
  const prevText = lastAppliedText;
  const clamped = Core.clampGrid(song, grid);
  const changed = state.revision !== lastSeenRevision;
  grid = clamped;
  lastSeenRevision = state.revision;
  paint();
  if (!changed) return;
  const nowText = Core.readingFor(song, voice, grid).text;
  if (clamped !== prevGrid) {
    announce(`谱已更新，第${prevGrid}格已不存在，已移到第${clamped}格。` + nowText, { force: true });
  } else if (nowText !== prevText) {
    // 音符与唱词一起更新后，只有当前位置读出的内容有变化才主动播报
    announce(nowText, { force: true });
  }
  // 内容没变时不打断团员，只在角落里提示"谱已更新"
  const hint = $("liveSync");
  hint.textContent = "谱已更新";
  clearTimeout(hint._timer);
  hint._timer = setTimeout(() => { hint.textContent = ""; }, 1200);
}

async function poll() {
  pollTimer = null;
  try {
    const r = await fetch("/api/state", { cache: "no-store" }).then((x) => x.json());
    $("connection").textContent = "已连接";
    applyState(r.empty ? null : r.state);
  } catch (e) {
    // 等更新/掉线时不清空手头的谱，键盘读谱继续可用
    $("connection").textContent = "连接中断，正在重试；仍可读上次收到的谱";
  } finally {
    schedule(POLL_MS);
  }
}

function schedule(ms) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, ms);
}

/* ---------------------------------------------------------------- 事件 */

function onKey(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const k = e.key;
  let handled = true;
  switch (k) {
    case "ArrowLeft": moveGrid(-1); break;
    case "ArrowRight": moveGrid(1); break;
    case "ArrowUp":
    case "PageUp": moveOnset(false); break;
    case "ArrowDown":
    case "PageDown": moveOnset(true); break;
    case "Home": if (song) { grid = 0; requestReading(); } break;
    case "End": if (song) { grid = Math.max(0, song.totalGrids - 1); requestReading(); } break;
    case "a": case "A": setVoice("A"); break;
    case "b": case "B": setVoice("B"); break;
    case "r": case "R": {
      if (!song) { announce("无谱，暂无可读内容。", { force: true }); break; }
      const text = Core.readingFor(song, voice, grid).text;
      lastSpoken = null;
      announce(text, { force: true });
      break;
    }
    default: handled = false;
  }
  if (handled) e.preventDefault();
}

document.addEventListener("keydown", onKey);
for (const [id, fn] of [
  ["prevGrid", () => moveGrid(-1)],
  ["nextGrid", () => moveGrid(1)],
  ["prevOnset", () => moveOnset(false)],
  ["nextOnset", () => moveOnset(true)],
  ["voiceA", () => setVoice("A")],
  ["voiceB", () => setVoice("B")],
  ["reread", () => onKey({ key: "r", preventDefault() {} })],
]) {
  // 鼠标点击后把焦点还给读谱区，键盘可接着读；用键盘激活按钮时不抢焦点
  $(id).addEventListener("click", (e) => {
    if (e.detail > 0) focusReader();
    fn();
  });
}

/** 点击下方按钮后把键盘焦点还给读谱区，保证后续按键仍可读谱。 */
function focusReader() {
  const r = $("reader");
  if (document.activeElement !== r) r.focus({ preventScroll: false });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) schedule(0);
});

// 暴露少量状态给自测脚本
window.__reader = {
  state: () => ({ song, voice, grid, lastSpoken, announceCount }),
  setState: applyState,
};

paint();
poll();
