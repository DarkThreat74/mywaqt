import { bwCoeffFor, effectiveBwLoadKg, bwCoeffAnywhere, findInTrees, evaluateProgression, SKILL_TREES } from './src/lib/workout/calisthenics';
console.log('pushup@80kg:', effectiveBwLoadKg('pushups', 0, 80));
console.log('pullup+20 belt @80:', effectiveBwLoadKg('pull-up', 20, 80));
console.log('dip-machine must be null:', bwCoeffFor('dip-machine'));
console.log('no bw:', effectiveBwLoadKg('pushups', 0, null));
console.log('skill synth:', bwCoeffAnywhere('skill:frontlever-tree:tuck'));
console.log('tree lookup pull-up:', findInTrees('pull-up')?.tree.key);
const tree = SKILL_TREES.find(t => t.key === 'pullup-tree')!;
const idx = tree.steps.findIndex(s => s.key === 'pullup');
console.log('advance verdict:', evaluateProgression(tree, idx, [
  { at: '2025-01-10', reps: 12, rir: 2 },
  { at: '2025-01-08', reps: 13, rir: 1 },
]).verdict);
console.log('regress verdict:', evaluateProgression(tree, idx, [
  { at: '2025-01-10', reps: 2, rir: 0 },
  { at: '2025-01-08', reps: 1, rir: 0 },
  { at: '2025-01-06', reps: 3, rir: 1 },
]).verdict);
console.log('trees:', SKILL_TREES.length, 'total steps:', SKILL_TREES.reduce((n,t)=>n+t.steps.length,0));
