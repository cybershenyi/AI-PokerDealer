'use strict';

// Identify the acquisition, not just the document. A second selection in
// the same document must invalidate results from the first selection.
function sameCapture(a, b) {
  return !!(a && b && a.token && a.token === b.token &&
    a.docId === b.docId && a.sourceLayerId === b.sourceLayerId &&
    a.sourceFile === b.sourceFile && a.maskFile === b.maskFile &&
    a.width === b.width && a.height === b.height &&
    Array.isArray(a.bounds) && a.bounds.length === 4 &&
    a.bounds.every((v,i) => v === b.bounds?.[i]));
}

function resolveTarget(store, ids) {
  const reject = reason => ({ok:false,status:'BLOCKED',detail:reason,reason});
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    return reject('请明确选择要写回的候选图，每张只选一次');
  const items = [];
  for (const id of ids) {
    const g = store.getGallery(id);
    const t = g?.taskId && store.getTask(g.taskId);
    if (!g || g.deleted || !t || t.status !== 'done' || !t.resultIds?.includes(id) ||
        t.batchId !== g.batchId || t.seat !== g.seat)
      return reject('结果已删除或来源不可验证，请重新生成');
    if (!sameCapture(t.snapshot, store.state.host))
      return reject('取图目标已更换或这张图没有原始选区，请手动置入');
    if (g.width !== t.snapshot.bounds[2] || g.height !== t.snapshot.bounds[3])
      return reject('结果尺寸与选区不一致，请手动置入');
    items.push(g);
  }
  items.sort((a,b) => a.seat-b.seat || a.subIndex-b.subIndex);
  return {ok:true,items,host:store.getTask(items[0].taskId).snapshot};
}

module.exports = { sameCapture, resolveTarget };
