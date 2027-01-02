import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { initialPlay, matchRule } from './logic';
import { readProgress, writeProgress } from './progress';
import { parseLevel, type LevelDefinition } from '../types/level.schema';

const raw = JSON.parse(fs.readFileSync('public/levels/dead-line-at-bhainsar/level.json', 'utf8'));
const parsed = parseLevel(raw);
if (!parsed.ok) throw new Error(parsed.errors.map((e) => `${e.path}: ${e.message}`).join('\n'));
const level: LevelDefinition = parsed.level;
const evidence = level.puzzles.filter((p) => p.id !== 'p-accuse');
const evidenceFlags = evidence.map((p) => {
  const flag = p.onSolve.find((a) => a.type === 'setFlag' && a.value === true);
  return flag?.type === 'setFlag' ? flag.flag : undefined;
});
const accusation = level.puzzles.find((p) => p.id === 'p-accuse')!;
const cabin = level.views.find((v) => v.id === 'cabin')!;
const accusationHotspot = cabin.hotspots.find((h) => h.id === 'hs-name-it')!;
const accusationRule = accusationHotspot.rules.find((r) => r.then.some((a) => a.type === 'openPuzzle' && a.puzzleId === 'p-accuse'))!;

describe('The Dead Line at Bhainsar evidence gate', () => {
  it('puts the accusation after all 25 evidence puzzles and requires each puzzle flag', () => {
    expect(level.puzzles.at(-1)?.id).toBe('p-accuse');
    expect(evidence).toHaveLength(25);
    expect(evidenceFlags.every((flag): flag is string => typeof flag === 'string')).toBe(true);
    expect(new Set(evidenceFlags).size).toBe(25);
    expect(accusationRule.when).toEqual(evidenceFlags.map((flag) => ({ type: 'flagEquals', flag, value: true })));
  });

  it('keeps the accusation locked for every incomplete evidence count and opens only at 25', () => {
    const base = initialPlay(level);
    for (let count = 0; count < evidenceFlags.length; count++) {
      const flags = Object.fromEntries(evidenceFlags.map((flag, i) => [flag, i < count]));
      const matched = matchRule(accusationHotspot.rules, { ...base, flags: { ...base.flags, ...flags } });
      expect(matched?.then.some((action) => action.type === 'openPuzzle' && action.puzzleId === 'p-accuse'), `${count} evidence puzzles`).toBe(false);
    }
    const complete = { ...base, flags: { ...base.flags, ...Object.fromEntries(evidenceFlags.map((flag) => [flag, true])) } };
    expect(matchRule(accusationHotspot.rules, complete)).toBe(accusationRule);
  });

  it('has no other route to open the accusation or set the winning proof flag', () => {
    const openers = level.views.flatMap((view) => view.hotspots.flatMap((hotspot) => hotspot.rules.flatMap((rule) =>
      rule.then.filter((action) => action.type === 'openPuzzle' && action.puzzleId === 'p-accuse').map(() => `${view.id}/${hotspot.id}`))));
    const proofWriters = level.views.flatMap((view) => view.hotspots.flatMap((hotspot) => hotspot.rules
      .filter((rule) => rule.then.some((action) => action.type === 'setFlag' && action.flag === 'proof_complete'))
      .map((rule) => ({ at: `${view.id}/${hotspot.id}`, when: rule.when }))));
    expect(openers).toEqual(['cabin/hs-name-it']);
    expect(proofWriters).toHaveLength(1);
    expect(proofWriters[0]).toMatchObject({ at: 'cabin/hs-name-it', when: accusationRule.when });
    expect(accusationRule.then.some((action) => action.type === 'addClue' && action.clueId === 'c-proof')).toBe(false);
    expect(accusation.onSolve.some((action) => action.type === 'addClue' && action.clueId === 'c-proof')).toBe(true);
    expect(level.puzzles.filter((p) => p.onSolve.some((a) => a.type === 'winGame')).map((p) => p.id)).toEqual(['p-accuse']);
  });
});

describe('The Dead Line at Bhainsar saved progress', () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const memory = new Map<string, string>();
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
    removeItem: (key: string) => { memory.delete(key); },
  };
  afterEach(() => {
    memory.clear();
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });

  it('restores the completed evidence gate after a reload', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
    const base = initialPlay(level);
    const flags = { ...base.flags, ...Object.fromEntries(evidenceFlags.map((flag) => [flag, true])), proof_complete: true, win_done: true };
    const solved = [...evidence.map((p) => p.id), 'p-accuse'];
    writeProgress(level.id, { play: { ...base, viewId: 'cabin', visited: [...base.visited, 'cabin'], flags, solved }, elapsed: 54 * 60_000, hintsUsed: {}, unread: [] });

    const resumed = readProgress(level.id, level)!;
    expect(resumed.play.solved).toEqual(solved);
    expect(resumed.play.flags).toMatchObject(flags);
    expect(resumed.elapsed).toBe(54 * 60_000);
    expect(matchRule(accusationHotspot.rules, resumed.play)).toBe(accusationRule);
  });
});
