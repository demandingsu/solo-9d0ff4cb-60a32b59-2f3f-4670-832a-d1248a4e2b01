"use strict";

/* 读谱纯逻辑单测（node --test 运行）。 */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const Core = require(path.join(__dirname, "..", "app", "static", "reader-core.js"));

/* 与服务端快照同构的小谱：
 * 高声部 A：C4 0-1, C4 2-3（相邻同高、各有起点）, E4 4-7
 * 低声部 B：C3 0-3, G3 4-7
 * 唱词「茉莉花」落在 0, 2, 4
 */
function makeState(over = {}) {
  const state = {
    instance: "test",
    songId: 1,
    revision: 0,
    lyrics: ["茉", "莉", "花"],
    totalGrids: 8,
    voices: {
      A: {
        notes: [
          { midi: 60, pitch: "C4", dur: 2, start: 0 },
          { midi: 60, pitch: "C4", dur: 2, start: 2 },
          { midi: 64, pitch: "E4", dur: 4, start: 4 },
        ],
        onsets: [0, 2, 4],
      },
      B: {
        notes: [
          { midi: 48, pitch: "C3", dur: 4, start: 0 },
          { midi: 55, pitch: "G3", dur: 4, start: 4 },
        ],
        onsets: [0, 4],
      },
    },
    sharedOnsets: [0, 4],
    alignment: [0, 2, 4],
    locked: [false, false, false],
  };
  return Object.assign(state, over);
}

test("格号夹在 0..总格数-1", () => {
  const s = makeState();
  assert.equal(Core.clampGrid(s, -5), 0);
  assert.equal(Core.clampGrid(s, 3), 3);
  assert.equal(Core.clampGrid(s, 99), 7);
  assert.equal(Core.clampGrid(s, 2.9), 2);
});

test("读出格号、声部、音高、起音/延音", () => {
  const s = makeState();
  const r0 = Core.readingFor(s, "A", 0);
  assert.match(r0.text, /^第0格，高声部，音高 C4，起音/);
  assert.equal(r0.isOnset, true);
  const r1 = Core.readingFor(s, "A", 1);
  assert.match(r1.text, /音高 C4，延音/);
  assert.equal(r1.isOnset, false);
  // 相邻同高音符的第二个起点也必须报"起音"
  const r2 = Core.readingFor(s, "A", 2);
  assert.match(r2.text, /音高 C4，起音/);
  assert.equal(r2.noteIndex, 1);
});

test("读出截至本格最近开始的唱词及其落拍", () => {
  const s = makeState();
  // 第 3 格：最近开始的唱词是「莉」(第 2 格)
  assert.match(Core.readingFor(s, "A", 3).text, /最近唱词：第2字「莉」，落拍第2格/);
  // 第 2 格正好是「莉」的落拍
  assert.match(Core.readingFor(s, "A", 2).text, /第2字「莉」，落拍第2格/);
  // 第 4 格「花」
  assert.match(Core.readingFor(s, "B", 5).text, /第3字「花」，落拍第4格/);
  const none = makeState({ alignment: [4, 6, 7] });
  assert.match(Core.readingFor(none, "A", 1).text, /本格之前还没有唱词/);
});

test("声部切换只换声部，格号不变", () => {
  const s = makeState();
  const a = Core.readingFor(s, "A", 3);
  const b = Core.readingFor(s, "B", 3);
  assert.equal(a.grid, 3);
  assert.equal(b.grid, 3);
  assert.match(a.text, /高声部，音高 C4，延音/);
  assert.match(b.text, /低声部，音高 C3，延音/);
});

test("本声部前后音符起点：相邻同高各有起点", () => {
  const s = makeState();
  assert.deepEqual(Core.onsetsFor(s, "A"), [0, 2, 4]);
  assert.equal(Core.nextOnset(s, "A", 0), 2);   // 不是 4，第二个 C4 自己是一个起点
  assert.equal(Core.nextOnset(s, "A", 2), 4);
  assert.equal(Core.nextOnset(s, "A", 4), null);
  assert.equal(Core.prevOnset(s, "A", 4), 2);
  assert.equal(Core.prevOnset(s, "A", 2), 0);
  assert.equal(Core.prevOnset(s, "A", 0), null);
  assert.deepEqual(Core.onsetsFor(s, "B"), [0, 4]);
  assert.equal(Core.nextOnset(s, "B", 1), 4);
});

test("起点缺省时按音符顺序推算", () => {
  const s = makeState();
  s.voices.A.notes = [
    { midi: 60, pitch: "C4", dur: 2 },
    { midi: 62, pitch: "D4", dur: 6 },
  ];
  assert.deepEqual(Core.onsetsFor(s, "A"), [0, 2]);
  assert.equal(Core.noteIndexAt(s, "A", 5), 1);
});

test("无谱时 clamp 退化到 0", () => {
  assert.equal(Core.clampGrid(null, 5), 0);
});
