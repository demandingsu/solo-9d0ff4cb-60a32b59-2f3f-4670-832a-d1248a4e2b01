"use strict";

/*
 * 读谱纯逻辑：给定服务端快照、声部与格号，产出朗读文本；并提供格/起音导航。
 * 同时供浏览器（window.ReaderCore）与 Node 自测（module.exports）使用。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ReaderCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const VOICE_NAME = { A: "高声部", B: "低声部" };

  function clampGrid(state, grid) {
    if (!state) return 0;
    const last = Math.max(0, state.totalGrids - 1);
    const n = Number.isFinite(grid) ? Math.trunc(grid) : 0;
    return Math.max(0, Math.min(last, n));
  }

  /** 按音符顺序补出起点，服务端已给 start 时以服务端为准。 */
  function notesOf(state, voice) {
    const src = (state.voices && state.voices[voice] && state.voices[voice].notes) || [];
    let pos = 0;
    return src.map((n) => {
      const item = { ...n, start: Number.isInteger(n.start) ? n.start : pos };
      pos = item.start + n.dur;
      return item;
    });
  }

  function noteIndexAt(state, voice, grid) {
    const notes = notesOf(state, voice);
    for (let i = 0; i < notes.length; i++) {
      if (grid >= notes[i].start && grid < notes[i].start + notes[i].dur) return i;
    }
    return -1;
  }

  /** 最近一个"落拍格不大于本格"的唱词字；没有则 null。 */
  function lastLyricAtOrBefore(state, grid) {
    const align = state.alignment || [];
    let found = null;
    for (let i = 0; i < align.length; i++) {
      if (align[i] <= grid) found = { index: i, char: state.lyrics[i], grid: align[i] };
      else break;
    }
    return found;
  }

  /**
   * 当前位置的完整朗读文本。
   * 顺序：格号、声部、音高、起音/延音、截至本格最近开始的唱词及其落拍。
   */
  function readingFor(state, voice, grid) {
    const g = clampGrid(state, grid);
    const v = voice === "B" ? "B" : "A";
    const vn = VOICE_NAME[v];
    const notes = notesOf(state, v);
    const idx = noteIndexAt(state, v, g);
    let notePart = "此处没有音符";
    if (idx >= 0) {
      const n = notes[idx];
      // 相邻同高音符也各自从自己的起点算"起音"
      const kind = n.start === g ? "起音" : "延音";
      notePart = `音高 ${n.pitch}，${kind}（本音第${n.start}格开始，共${n.dur}格）`;
    }
    const lyric = lastLyricAtOrBefore(state, g);
    const lyricPart = lyric
      ? `最近唱词：第${lyric.index + 1}字「${lyric.char}」，落拍第${lyric.grid}格`
      : "本格之前还没有唱词";
    return {
      text: `第${g}格，${vn}，${notePart}；${lyricPart}。`,
      grid: g,
      voice: v,
      noteIndex: idx,
      isOnset: idx >= 0 && notes[idx].start === g,
      lyric,
    };
  }

  /** 本声部全部音符起点（相邻同高也各算一个），升序。 */
  function onsetsFor(state, voice) {
    return notesOf(state, voice).map((n) => n.start);
  }

  function nextOnset(state, voice, grid) {
    return onsetsFor(state, voice).find((o) => o > grid) ?? null;
  }

  function prevOnset(state, voice, grid) {
    const list = onsetsFor(state, voice);
    for (let i = list.length - 1; i >= 0; i--) if (list[i] < grid) return list[i];
    return null;
  }

  return {
    VOICE_NAME,
    clampGrid,
    notesOf,
    noteIndexAt,
    lastLyricAtOrBefore,
    readingFor,
    onsetsFor,
    nextOnset,
    prevOnset,
  };
});
